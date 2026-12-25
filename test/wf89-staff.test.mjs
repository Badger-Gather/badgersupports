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
import { recordMood, afterParts } from "../netlify/lib/mood.mjs";
import { returnPath } from "../netlify/lib/staff.mjs";
import { publishRevision, listRevisions, currentRevision } from "../netlify/lib/published.mjs";
import { saveEdit, editEntry } from "../netlify/lib/edits.mjs";
import { ICONS } from "../src/render/icons.mjs";
import { BLOCKS } from "../src/render/registry.mjs";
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
  assert.deepEqual(r.afterParts, { before: "", link: "Peer support groups", rest: " are entirely drop-in. No sign-up, no commitment, come alone or bring a friend!" });
  assert.equal(r.afterParts.before + r.afterParts.link + r.afterParts.rest, cfg.after, "the split keeps the line's words exactly");
});

test("WF89-54: a set whose named link words are not in its line answers with the plain line and no link", () => {
  const cfg = JSON.parse(read("content/widgets/mood.json"));
  assert.deepEqual(afterParts({ ...cfg, afterLink: "Words the line does not hold" }), { before: cfg.after, link: null, rest: "" });
  assert.deepEqual(afterParts({ ...cfg, afterLink: undefined }), { before: cfg.after, link: null, rest: "" });
  assert.deepEqual(afterParts({ ...cfg, afterHref: null }), { before: cfg.after, link: null, rest: "" });
});

test("WF89-18: the mood client keeps one count per visit in session state", () => {
  const src = read("src/client/mood.js");
  assert.match(src, /sessionStorage/);
  assert.match(src, /finish\(kept\)/, "a tap whose marker was kept leaves the buttons disabled (Q-1418)");
});

test("WF89-18: the one-tap rule is exercised across a reload, not only read in the source", async () => {
  const cfg = JSON.parse(read("content/widgets/mood.json"));
  /* A fake page: just enough of the document for the client to run, over a session
     store the test keeps, so a second load of the module is a reload of the page. */
  const store = new Map();
  let sends = 0;
  const el = (tag) => ({
    tag, children: [], dataset: {}, className: "", textContent: "", hidden: false, disabled: false, value: "", attrs: {},
    style: { setProperty() {} },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    removeAttribute(k) { delete this.attrs[k]; },
    append(...kids) { this.children.push(...kids); },
    replaceChildren(...kids) { this.children = [...kids]; },
    focus() {},
  });
  const load = async (stamp) => {
    const buttons = cfg.moods.map((m) => { const b = el("button"); b.value = m.id; b.dataset.color = m.color; return b; });
    const listeners = {};
    const form = el("form");
    form.querySelectorAll = (sel) => (sel === ".mood-btn" ? buttons : []);
    form.addEventListener = (name, fn) => { listeners[name] = fn; };
    const out = el("div");
    globalThis.document = {
      querySelector: (sel) => (sel === "form[data-mood]" ? form : sel === "[data-mood-result]" ? out : null),
      getElementById: () => null,
      createElement: (tag) => el(tag),
    };
    await import(`../src/client/mood.js?load=${stamp}`);
    return { buttons, submit: (btn) => listeners.submit({ preventDefault() {}, submitter: btn }) };
  };
  const kept = {};
  for (const k of ["document", "window", "sessionStorage", "fetch", "requestAnimationFrame"]) kept[k] = globalThis[k];
  globalThis.window = { matchMedia: () => ({ matches: true }) };
  globalThis.sessionStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
  globalThis.fetch = async () => {
    sends++;
    return { ok: true, json: async () => ({ ok: true, total: 1, message: cfg.moods[0].messages[0], counts: cfg.moods.map((m) => ({ id: m.id, label: m.label, color: m.color, n: 1 })), after: cfg.after, afterHref: cfg.afterHref }) };
  };
  globalThis.requestAnimationFrame = () => {};
  try {
    const first = await load(1);
    assert.ok(first.buttons.every((b) => !b.disabled), "a first visit leaves every feeling open");
    await first.submit(first.buttons[0]);
    assert.equal(sends, 1, "the tap is sent once");
    assert.equal(store.get("bss-mood-counted"), cfg.moods[0].id, "the tap is marked in session state");
    assert.ok(first.buttons.every((b) => b.disabled), "the buttons rest disabled after the saved tap");

    const second = await load(2);
    assert.ok(second.buttons.every((b) => b.disabled), "after a reload the buttons start disabled, before any tap");
    assert.equal(second.buttons[0].attrs["aria-pressed"], "true", "the feeling chosen before the reload is the pressed one");
    assert.ok(second.buttons.slice(1).every((b) => b.attrs["aria-pressed"] === "false"), "and no other feeling is pressed");
    await second.submit(second.buttons[1]);
    assert.equal(sends, 1, "a tap after the reload sends nothing — one count per visit");
  } finally {
    for (const [k, v] of Object.entries(kept)) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; }
  }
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
  for (const e of icons) assert.deepEqual(e.options, ICONS, "an icon value lists the complete icon set, in its own order — not only its own icon, and not a shorter list");
  const words = Object.entries(c.editable).filter(([target, e]) => target.startsWith("page:") && !e.kind);
  assert.ok(words.length, "the map has page words");
  const byPage = new Map(c.pages.map((p) => [p.id, p]));
  for (const [target, e] of words) {
    const [, pageId, rest] = target.split(":");
    const block = (byPage.get(pageId)?.blocks || []).find((b) => b.id === rest.split("/")[0]);
    assert.ok(block, `${target}: the word's section stands on its page`);
    const name = typeof block.title === "string" && block.title.trim() ? block.title.trim() : BLOCKS[block.type]?.label;
    assert.equal(e.where, name || undefined, `${target}: the word names the section it stands in — its block's heading, or the block kind's name where the block carries none`);
  }
});

test("WF89-88: the versions list says how much each version carries", async () => {
  await freshServer();
  const who = { sub: "wf89", name: "Fixture Director" };
  /* The revision under test is nonempty by construction: one word is saved first, so a
     version whose counts read 0 / false cannot satisfy the list's metadata. */
  const c = loadContent({ edits: {} });
  const target = Object.entries(c.editable).find(([, e]) => !e.kind && typeof e.shown === "string" && e.shown.length > 60)?.[0];
  assert.ok(target, "the map has a prose word to save");
  const entry = await editEntry(target);
  await saveEdit(who, { target, expected: entry.current, value: `${entry.current} Revised.` });
  const published = await publishRevision(who);
  const revision = await currentRevision();
  assert.equal(Object.keys(revision.edits).length, 1, "the published revision carries the one saved word");
  const list = await listRevisions();
  assert.equal(list.length, 1);
  assert.equal(list[0].n, published.n);
  assert.equal(list[0].by, "Fixture Director");
  assert.equal(list[0].words, Object.keys(revision.edits).length, "the list's word count is the revision's own count");
  assert.ok(list[0].words >= 1, "and that count is not the empty revision's zero");
  assert.equal(list[0].structure, !!revision.structure, "the list's structure flag is the revision's own");
});

test("Q-1407: a delivery-detail response lands only in the dialog opening that asked for it, and a sections response for a previous page selection is rejected", () => {
  const src = read("src/client/staff.js");
  const detail = src.slice(src.indexOf("async function loadDeliveryDetail"), src.indexOf("function deliveryDetailView"));
  assert.match(detail, /if \(!detailBox \|\| detailBox\.form !== f\) return;/, "the delivery response checks the dialog still shows the form it was fetched for");
  const sections = src.slice(src.indexOf("function sectionsBox"), src.indexOf("function pagesSection"));
  assert.match(sections, /const asked = page;/, "the sections load captures the page it asked for");
  assert.match(sections, /if \(page !== asked\) return;/, "a sections response for a previous selection is discarded before it is assigned or drawn");
});

test("Q-1409: a page card carries its own actions without opening Sections, and a numeric feeling label gets an id the server accepts", () => {
  const src = read("src/client/staff.js");
  assert.match(src, /side\.length \? el\("div", \{ className: "staff-actions" \}, \.\.\.side\) : null/, "the card renders its page actions in its own actions row, and nothing when it has none (Q-2557)");
  assert.ok(!src.includes("sections.attach"), "opening Sections no longer inserts the page actions");
  assert.ok(!src.includes("attach(nodes, drawer)"), "the sections box no longer takes the card's actions and drawer in");
  const slug = src.slice(src.indexOf("const moodSlug"), src.indexOf("function collectMood"));
  assert.match(slug, /feeling_\$\{slug\}/, "a slug that does not start with a letter is prefixed");
  assert.match(slug, /\.slice\(0, 40\)/, "a generated id stays within the server's 40-character limit");
});

test("Q-1413: the retained page keeps no console dialogs, the console module load is bounded, and a timed-out body read counts as failed", () => {
  const src = read("src/client/staff-signin.js");
  assert.match(src, /document\.querySelectorAll\("dialog\.staff-dialog, \[data-edit-ui\]"\)\.forEach\(\(n\) => n\.remove\(\)\)/, "pagehide removes the console's body-level dialogs and edit layer");
  assert.match(src, /const exit = document\.querySelector\("\[data-safety-exit\]"\);\s*if \(exit && exit\.closest\("\[data-edit-ui\]"\)\) document\.body\.append\(exit\);/, "the Safety Exit is put back on the body before the edit layer comes off (P18-36)");
  assert.match(src, /import\("\/api\/staff\/client\/edit\.js"\)\.then\(\(m\) => m\.remount\?\.\(\)\)/, "a restored page asks the edit module to remount (P18-37)");
  const editSrc = read("src/client/edit.js");
  assert.match(editSrc, /export async function remount\(\) \{\s*if \(!document\.querySelector\("\[data-edit-ui\]"\)\) await start\(\);\s*\}/, "the edit module exposes a guarded remount (P18-37)");
  const mount = src.slice(src.indexOf("async function mountConsole"), src.indexOf("async function check"));
  assert.match(mount, /Promise\.race\(\[\s*import\("\/api\/staff\/client\/staff\.js"\),/, "the module load races a deadline");
  assert.match(mount, /limit\.signal\.addEventListener\("abort"/, "the deadline's abort settles the race");
  const call = src.slice(src.indexOf("async function call"), src.indexOf("/* Where Sign in comes back to"));
  assert.match(call, /if \(body === null\) return \{ status: 0, body: \{\} \};/, "an unreadable body is a failed call, not an empty answer under a good status");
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
