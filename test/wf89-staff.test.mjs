/* WF89 stream S6 (staff console, editor, mood, wall): the server halves of items 18, 19, 20,
   54, 55, 82, 84, 87 and 88. Fixture only — nobody here is a real person. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import { freshServer } from "./helpers.mjs";
import { q, one } from "../netlify/lib/db.mjs";
import { deliveryCounts } from "../netlify/lib/deliver.mjs";
import { formsFor } from "../netlify/lib/answers.mjs";
import { recordMood } from "../netlify/lib/mood.mjs";
import { returnPath } from "../netlify/lib/staff.mjs";
import { publishRevision, listRevisions } from "../netlify/lib/published.mjs";
import { loadContent } from "../ops/build.mjs";
import wallBlock from "../src/render/blocks/wall.mjs";

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

test("WF89-84: the sign-in return path keeps a staff view hash, and nothing else extra", () => {
  assert.equal(returnPath("/staff/#forms"), "/staff/#forms");
  assert.equal(returnPath("/staff/#words"), "/staff/#words");
  assert.equal(returnPath("/staff/"), "/staff/");
  assert.equal(returnPath("/staff/#Forms!"), "/staff/");
  assert.equal(returnPath("/staff/#forms?x=1"), "/staff/");
  assert.equal(returnPath("//evil.example/"), "/staff/");
  assert.equal(returnPath("https://evil.example/"), "/staff/");
});

test("WF89-19/20: delivery counts cover every kind, held mail, and a stuck row's reason", async () => {
  await freshServer();
  const sub = await one(`INSERT INTO submissions (ref, form_key, form_version, idem_key, answers, anonymous)
    VALUES ('wf89-fixture-0001', 'workshop-request', 1, 'wf89-fixture', '{}'::jsonb, false) RETURNING id`);
  const rows = [
    ["connect.ingest", "stuck", "file.changed"],
    ["mail.receipt", "held", null],
    ["mail.notify", "failed", "send.failed"],
    ["sheets.backup", "stuck", "backup.missing"],
  ];
  for (const [kind, state, err] of rows) {
    await q("INSERT INTO outbox (submission_id, kind, state, dedupe_key, last_error) VALUES ($1, $2, $3, $4, $5)",
      [sub.id, kind, state, `wf89-${kind}`, err]);
  }
  const counts = (await deliveryCounts())["workshop-request"];
  assert.equal(counts.stuck, 1);
  assert.equal(counts.lastError, "file.changed", "a stuck ingest row keeps its reason (20)");
  assert.equal(counts.heldMail, 1, "held receipts are counted (19)");
  assert.equal(counts.mailFailed, 1);
  assert.equal(counts.backupStuck, 1);
  assert.equal(counts.kinds["sheets.backup"].lastError, "backup.missing");
  assert.equal(counts.kinds["mail.receipt"].held, 1);

  const who = { sub: "wf89", name: "Fixture Director", scopes: ["forms.read:*", "site.edit"] };
  const r = await formsFor(who);
  assert.equal(r.deliveryState.senderVerified, false, "no verified sender is reported as such (19)");
  assert.equal(r.deliveryState.backupSet, false);
  const form = r.forms.find((f) => f.key === "workshop-request");
  assert.equal(form.delivery.heldMail, 1);
  assert.equal(form.delivery.lastError, "file.changed");
});

test("WF89-54: a mood tap answers with the after line's link; the build's set carries it", async () => {
  await freshServer();
  const cfg = JSON.parse(read("content/widgets/mood.json"));
  assert.equal(cfg.afterHref, "/join/peer-support-groups/");
  const r = await recordMood(cfg.moods[0].id, new Date(), cfg);
  assert.equal(r.after, cfg.after);
  assert.equal(r.afterHref, "/join/peer-support-groups/");
});

test("WF89-18: the mood client keeps one count per visit in session state", () => {
  const src = read("src/client/mood.js");
  assert.match(src, /sessionStorage/);
  assert.match(src, /finish\(true\)/, "a saved tap leaves the buttons disabled");
});

test("WF89-55: the wall renders a previous-notes button beside Show Other Notes", () => {
  const notes = Array.from({ length: 12 }, (_, i) => `Fixture note ${i + 1}`);
  const ctx = { data: { wallNotes: notes, wallSample: null }, today: "2026-12-03", t: (k) => ({ "wall.more": "Show Other Notes", "wall.back": "Show Previous Notes" })[k] || k };
  const out = String(wallBlock.render({ id: "b-wall", title: "Wall of Support", show: 8 }, ctx));
  assert.match(out, /data-wall-more/);
  assert.match(out, /data-wall-back/);
  assert.match(out, /Show Previous Notes/);
});

test("WF89-82/87: the editable map sends icon options and names a page word's section", () => {
  const c = loadContent({ edits: {} });
  const icons = Object.values(c.editable).filter((e) => e.kind === "icon");
  assert.ok(icons.length, "the map has icon values");
  for (const e of icons) assert.ok(Array.isArray(e.options) && e.options.length > 1, "an icon value lists every icon, not only its own");
  const words = Object.entries(c.editable).filter(([target, e]) => target.startsWith("page:") && !e.kind);
  assert.ok(words.some(([, e]) => typeof e.where === "string" && e.where.length), "page words carry their section name");
});

test("WF89-88: the versions list says how much each version carries", async () => {
  await freshServer();
  await publishRevision({ name: "Fixture Director" });
  const list = await listRevisions();
  assert.ok(list.length >= 1);
  assert.equal(typeof list[0].words, "number");
  assert.equal(typeof list[0].structure, "boolean");
});

test("Q-1408: a pages conflict refreshes only the version, the mood save posts its own token, and an event save carries fields the form does not edit", () => {
  const src = read("src/client/staff.js");
  const pages = src.slice(src.indexOf("function pagesSection"), src.indexOf("function siteSection"));
  assert.match(pages, /if \(r\.status === 409\) await refreshVersion\(\);/, "the pages send refreshes the version on a conflict instead of redrawing the list");
  assert.match(pages, /async function refreshVersion\(\)/, "the version-only refresh exists");
  assert.match(src, /let moodSeen = null;/, "the mood part tracks its own token");
  assert.match(src, /moodSeen = \{ version: now\.version, values: JSON\.stringify\(now\.moodCheckin\?\.moods \|\| \[\]\) \};/, "filling the mood rows records the token against the set they were filled from");
  assert.match(src, /expected: moodSeen \? moodSeen\.version : seen\.version/, "the mood save posts the mood token, not the settings token");
  assert.match(src, /ev\?\.primary\?\.icon \? \{ icon: ev\.primary\.icon \} : \{\}/, "the primary link's icon is carried through an event save");
  assert.match(src, /ev\?\.highlights\?\.photos\?\.\[2\]/, "a third highlights photo is carried through an event save");
  assert.match(src, /ev\?\.programme\?\.photos\?\.\[2\]/, "a third programme photo is carried through an event save");
});
