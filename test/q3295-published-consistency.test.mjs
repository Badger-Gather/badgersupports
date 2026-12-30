/* Q-3295: (1) when a claimed revision number already holds the same snapshot, current must
   move to that reserved record itself — its own at/by — not to this publish's re-dated copy.
   (2) The stamp watermark must not strand a save: a publish whose stamp already counts a
   history row whose words never reached its revision (a lower-id save committing after the
   stamp was read) must not make the next publish report "kept" while the words differ. */

import test from "node:test";
import assert from "node:assert/strict";
import { freshServer } from "./helpers.mjs";
import { serverContent } from "../netlify/lib/content.mjs";
import { many } from "../netlify/lib/db.mjs";
import { saveEdit } from "../netlify/lib/edits.mjs";
import { useStore, memoryStore, currentRevision, publishRevision } from "../netlify/lib/published.mjs";

const WHO = { sub: "fictional-editor", name: "Fictional Editor" };
const HERO = "page:pg-home:b-home-hero/title";
const shown = () => serverContent().editable[HERO].shown;

test("Q-3295: a same-snapshot reservation moves current to the reserved record itself", async () => {
  await freshServer();
  const store = memoryStore();
  useStore(store);
  await saveEdit(WHO, { target: HERO, expected: shown(), value: "reserved snapshot words" });
  const stamp = Number((await many("SELECT max(id) AS id FROM content_edit_history"))[0].id);
  const reserved = { schema: "bss.revision/1", n: 1, at: "2026-10-20T11:30:00.000Z", by: "Fictional First Publisher", stamp, edits: { [HERO]: "reserved snapshot words" } };
  await store.set("revisions/1", reserved);
  const out = await publishRevision(WHO, { now: new Date("2026-10-20T12:00:00Z") });
  assert.equal(out.n, 1);
  assert.equal(out.at, reserved.at, "the publish reports the reserved record's own time");
  assert.deepEqual(await currentRevision(), reserved, "current is the reserved record, whole — not a re-dated, re-attributed copy");
  assert.deepEqual(await store.get("revisions/1"), reserved, "the reserved record stands as written");
});

test("Q-3295: a stamp that counted a stranded save does not keep its words unpublished", async () => {
  await freshServer();
  const store = memoryStore();
  useStore(store);
  await saveEdit(WHO, { target: HERO, expected: shown(), value: "first published words" });
  const first = await publishRevision(WHO, { now: new Date("2026-10-20T12:00:00Z") });
  assert.equal(first.n, 1);
  await saveEdit(WHO, { target: HERO, expected: "first published words", value: "stranded words" });
  const stamp = Number((await many("SELECT max(id) AS id FROM content_edit_history"))[0].id);
  /* The state the faulty publish left behind: current's stamp already counts the stranded
     save's history row, but its edits still hold the older words. */
  const faulty = { ...(await currentRevision()), stamp };
  await store.set("current", faulty);
  const next = await publishRevision(WHO, { now: new Date("2026-10-20T12:05:00Z") });
  assert.equal(next.kept, undefined, "the next publish is not told there is nothing new");
  assert.equal((await currentRevision()).edits[HERO], "stranded words", "the stranded save is published by the next publish");
  const again = await publishRevision(WHO, { now: new Date("2026-10-20T12:06:00Z") });
  assert.equal(again.kept, true, "with the words matching, a repeat publish is still kept — no duplicate revision");
});
