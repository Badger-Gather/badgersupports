/* Q-1476 — the concurrent publish/save races of PR #14 (T14-M17–T14-M21, T14-24, DS-17), each with the
   state it must leave behind:
     M21  two first saves of one place: one lands, the other is refused against the winner's words;
     M19  two publishers never share a revision number or overwrite each other's history entry;
     DS-17 a slower publisher's older snapshot never replaces a newer current;
     M20  a save landing during a publish is in the revision or ahead of its stamp, never both omitted
          and counted;
     M17  a restore decides from the locked state — both tables locked, the change list recomputed
          inside the transaction (carried by a source check plus the stale-token behaviour);
     M18  a restore never rewrites the words of a page or section made after the restored revision;
     T14-24 a revision that cannot be read says "waiting", never "on the site".
   Fictional people and words only, against a fresh PGlite database per case (test/helpers.mjs). */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { freshServer } from "./helpers.mjs";
import { serverContent } from "../netlify/lib/content.mjs";
import { freshPglite, useAdapter, many, q } from "../netlify/lib/db.mjs";
import { saveEdit, editEntry, waitingCount } from "../netlify/lib/edits.mjs";
import { useStore, memoryStore, currentRevision, publishRevision } from "../netlify/lib/published.mjs";
import { restoreRevision, restoreToken } from "../netlify/lib/structure.mjs";
import { emptyStructure } from "../src/shared/structure.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const WHO = { sub: "fictional-editor", name: "Fictional Editor" };
const HERO = "page:pg-home:b-home-hero/title";
const shown = () => serverContent().editable[HERO].shown;
const until = async (fn, label) => { for (let i = 0; i < 200; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 5)); } throw new Error(`timed out waiting: ${label}`); };

test("M21: two first saves of one place — one lands, the other is refused against the winner's words", async () => {
  await freshServer();
  const from = shown();
  const results = await Promise.allSettled([
    saveEdit(WHO, { target: HERO, expected: from, value: "first concurrent words" }),
    saveEdit(WHO, { target: HERO, expected: from, value: "second concurrent words" }),
  ]);
  const landed = results.filter((r) => r.status === "fulfilled");
  const refused = results.filter((r) => r.status === "rejected");
  assert.equal(landed.length, 1, "exactly one save lands");
  assert.equal(landed[0].value.changed, true);
  assert.equal(refused.length, 1, "the other is refused, not overwritten in silence");
  assert.equal(refused[0].reason.status, 409);
  assert.equal(refused[0].reason.code, "edit.conflict");
  const winner = (await editEntry(HERO)).current;
  assert.ok(["first concurrent words", "second concurrent words"].includes(winner));
  assert.equal(refused[0].reason.extra.current, winner, "the refusal names the winner's words as what is there now");
  const history = await many("SELECT value, previous FROM content_edit_history WHERE target = $1", [HERO]);
  assert.equal(history.length, 1, "history holds the one save that landed");
  assert.equal(history[0].value, winner);
  assert.equal(history[0].previous, from, "and its previous is the build's words, as they were");
});

test("M19 + DS-17: a publisher paused mid-landing is never overwritten by the older snapshot it read first", async () => {
  await freshServer();
  await saveEdit(WHO, { target: HERO, expected: shown(), value: "words the first publisher read" });
  const base = memoryStore();
  let release;
  const gate = new Promise((r) => { release = r; });
  let armed = true;
  useStore({
    ...base,
    setIf: async (key, value, tag) => {
      if (armed && key === "current") { armed = false; await gate; }
      return base.setIf(key, value, tag);
    },
  });
  const first = publishRevision(WHO, { now: new Date("2026-10-20T12:00:00Z") });
  await until(async () => !!(await base.get("revisions/1")), "the first publisher writes its history entry");
  await saveEdit(WHO, { target: HERO, expected: "words the first publisher read", value: "newer words, saved while it landed" });
  const second = publishRevision(WHO, { now: new Date("2026-10-20T12:01:00Z") });
  await new Promise((r) => setTimeout(r, 100));
  release();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a.n, 1);
  assert.equal(b.n, 2, "the second publisher takes the next number, never the same one");
  const current = await currentRevision();
  assert.equal(current.n, 2);
  assert.deepEqual(current.edits, { [HERO]: "newer words, saved while it landed" }, "current is the newer snapshot");
  assert.deepEqual((await base.get("revisions/1")).edits, { [HERO]: "words the first publisher read" }, "the first history entry stands as written");
  assert.deepEqual((await base.get("revisions/2")).edits, { [HERO]: "newer words, saved while it landed" });
});

test("M20: a save landing during a publish is in the revision, and the next publish still counts it", async () => {
  await freshServer();
  await saveEdit(WHO, { target: HERO, expected: shown(), value: "words before the publish" });
  const first = await publishRevision(WHO, { now: new Date("2026-10-20T12:00:00Z") });
  await saveEdit(WHO, { target: HERO, expected: "words before the publish", value: "words saved before the raced publish" });
  const stampBefore = Number((await many("SELECT max(id) AS id FROM content_edit_history"))[0].id);
  // Wrap the installed adapter: the publish's own read of the saved words first lands one more save.
  const { getAdapter } = await import("../netlify/lib/db.mjs");
  const installed = await getAdapter();
  let armed = true;
  useAdapter({
    ...installed,
    query: async (text, params = []) => {
      if (armed && /FROM content_edits/.test(text) && !/FOR UPDATE/.test(text)) {
        armed = false;
        await saveEdit(WHO, { target: HERO, expected: "words saved before the raced publish", value: "words landing during the publish" });
      }
      return installed.query(text, params);
    },
  });
  const raced = await publishRevision(WHO, { now: new Date("2026-10-20T12:02:00Z") });
  useAdapter(installed);
  assert.equal(raced.n, first.n + 1);
  const revision = await currentRevision();
  assert.equal(revision.edits[HERO], "words landing during the publish", "the mid-publish save is in the words");
  assert.equal(revision.stamp, stampBefore, "and the stamp does not claim the history row it landed with");
  const next = await publishRevision(WHO, { now: new Date("2026-10-20T12:03:00Z") });
  assert.equal(next.kept, undefined, "so the next publish is not told there is nothing new");
  assert.equal((await currentRevision()).stamp, stampBefore + 1);
});

test("M17 + M18: a restore replaces only what the restored revision held, from the state it locked", async () => {
  await freshServer();
  await saveEdit(WHO, { target: HERO, expected: shown(), value: "hero words at the revision" });
  const published = await publishRevision(WHO, { now: new Date("2026-10-20T12:00:00Z") });
  const revision = await currentRevision();
  assert.equal(revision.n, published.n);
  // A page made after that revision, with words of its own, then an edit saved on it.
  const doc = emptyStructure();
  doc.pages["pg-made"] = { state: "live", page: { id: "pg-made", title: "Made Page", blocks: [{ id: "b-made", type: "hero", title: "made page words" }] } };
  await q("INSERT INTO site_structure (doc, action, page_id, edited_by, edited_name) VALUES ($1::jsonb, $2, $3, $4, $5)",
    [JSON.stringify(doc), "add", "pg-made", WHO.sub, WHO.name]);
  const MADE = "page:pg-made:b-made/title";
  await saveEdit(WHO, { target: MADE, expected: "made page words", value: "made page words, edited since" });
  await saveEdit(WHO, { target: HERO, expected: "hero words at the revision", value: "hero words moved on" });
  // A token read before a further save refuses the restore outright (the token is the locked state).
  const staleToken = await restoreToken();
  await saveEdit(WHO, { target: HERO, expected: "hero words moved on", value: "hero words moved on again" });
  await assert.rejects(restoreRevision(WHO, revision, staleToken), (e) => e.status === 409 && e.code === "versions.conflict");
  assert.equal((await editEntry(HERO)).current, "hero words moved on again", "the refused restore changed nothing");
  const restored = await restoreRevision(WHO, revision, await restoreToken());
  assert.equal(restored.words, 1, "only the hero words were the restore's to replace");
  assert.equal((await editEntry(HERO)).current, "hero words at the revision");
  assert.equal((await editEntry(MADE)).current, "made page words, edited since",
    "the page made since keeps its saved words — the restore does not write its original words over them");
  const history = await many("SELECT value, previous FROM content_edit_history WHERE target = $1 ORDER BY id DESC LIMIT 1", [HERO]);
  assert.equal(history[0].previous, "hero words moved on again", "history records the words actually replaced");
});

test("T14-24: a revision that cannot be read says waiting; a confirmed empty store does not", async () => {
  await freshServer();
  const from = shown();
  await saveEdit(WHO, { target: HERO, expected: from, value: "words on their way back" });
  await saveEdit(WHO, { target: HERO, expected: "words on their way back", value: from });
  assert.equal((await editEntry(HERO)).waiting, false, "saved back to the build's words, nothing published yet: not waiting");
  useStore({ kind: "broken", get: async () => { throw new Error("store down"); }, set: async () => {} });
  const was = console.error;
  console.error = () => {};
  try {
    assert.equal((await editEntry(HERO)).waiting, true, "the read failed, so the words are not known to be on the site");
    assert.equal(await waitingCount(), 1);
  } finally { console.error = was; }
});

test("the race fixes stay in the code (the mechanically detectable carriers)", () => {
  const edits = read("netlify/lib/edits.mjs");
  const save = edits.slice(edits.indexOf("export async function saveEdit"));
  assert.match(save, /pg_advisory_xact_lock/, "saveEdit serializes one target before it reads the row (M21)");
  assert.ok(save.indexOf("pg_advisory_xact_lock") < save.indexOf("WHERE target = $1 FOR UPDATE"), "the lock precedes the row read");
  const structure = read("netlify/lib/structure.mjs");
  const restore = structure.slice(structure.indexOf("export async function restoreRevision"));
  assert.match(restore, /LOCK TABLE content_edits IN EXCLUSIVE MODE/, "restore locks the edits table (M17)");
  assert.ok(restore.indexOf("LOCK TABLE content_edits") < restore.indexOf("const changes = []"), "the change list is computed after the locks");
  const published = read("netlify/lib/published.mjs");
  const publish = published.slice(published.indexOf("export async function publishRevision"));
  assert.match(publish, /setNew\(`revisions\//, "the history number is claimed create-only (M19)");
  assert.match(publish, /setIf\("current"/, "current is replaced conditionally on the read it compared (DS-17)");
  assert.ok(publish.indexOf("max(id) AS id FROM content_edit_history") < publish.indexOf("revisionEdits(doc)"), "the stamp is read before the words (M20)");
});

test("P19-2: an abandoned revision reservation is recovered, not retried forever", async () => {
  await freshServer();
  const store = memoryStore();
  useStore(store);
  await saveEdit(WHO, { target: HERO, expected: shown(), value: "words at the first revision" });
  const first = await publishRevision(WHO, { now: new Date("2026-10-20T12:00:00Z") });
  assert.equal(first.n, 1);
  await saveEdit(WHO, { target: HERO, expected: "words at the first revision", value: "words saved after the first revision" });
  // A publisher claimed number 2 long ago and died before moving "current": the
  // reservation stands with a snapshot no later publish can claim or pass.
  await store.set("revisions/2", { schema: "bss.revision/1", n: 2, at: "2026-10-20T11:00:00.000Z", by: "Fictional Crashed Publisher", stamp: 999999, edits: { [HERO]: "words the crashed publisher read" } });
  const recovered = await publishRevision(WHO, { now: new Date("2026-10-20T12:01:00Z") });
  assert.equal(recovered.n, 2, "the next publish completes the abandoned reservation instead of exhausting its retries");
  assert.equal(recovered.kept, true, "the recovered revision is the newer snapshot, so it is kept as published");
  const current = await currentRevision();
  assert.equal(current.n, 2);
  assert.equal(current.edits[HERO], "words the crashed publisher read", "current is the recovered reservation, whole");
});
