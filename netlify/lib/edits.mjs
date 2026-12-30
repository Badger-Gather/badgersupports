/* The edit button's store: words staff changed on the site, kept in content_edits (migration 002).
 * A save publishes them: the router writes every saved word as the next published revision
 * (published.mjs), and the pages are drawn with it (pages.mjs). The edits file (editsFile, below)
 * is the same words, for a build, with the floor each word was saved against recorded beside it,
 * so a build can refuse a word the files changed in the meantime instead of losing it silently.
 * src/shared/edits.mjs says how either is laid over the content.
 *
 * The build's editable map (server.json) says, for every word the button can reach, what the
 * build's pages show (shown) and what the shipped files say where an edit moved it (floor). A row here
 * is the newest words for one place, and it is "waiting" while the published revision (or, before
 * any revision, the build) still shows something else.
 *
 * Every save also adds a row to content_edit_history (migration 005), in the same transaction.
 * Rows in either table are never deleted, and history rows are never changed. Putting the original
 * back, or restoring an earlier version, saves those words like any other edit, so it becomes the
 * newest version and the next download carries it as well.
 */

import { many, tx } from "./db.mjs";
import { serverContent } from "./content.mjs";
import { HttpError } from "./http.mjs";
import { EDITS_SCHEMA, editProblem, valueProblem, pageStrings, pageValues, parseTarget } from "../../src/shared/edits.mjs";
import { ICONS } from "../../src/render/icons.mjs";
import { currentRevision } from "./published.mjs";
import { structureNow } from "./structure.mjs";

const PAGE_RE = /^pg-[a-z0-9-]{1,60}$/;

const buildMap = () => serverContent().editable || {};
export const original = (e) => (e.floor !== undefined ? e.floor : e.shown);

/* The build's map, with every word and value of each page made on the staff page (src/shared/structure.mjs), whose
   floor is the page as it was made. */
export function editableFor(doc) {
  const map = { ...buildMap() };
  const add = (page) => {
    for (const s of pageStrings(page)) {
      const block = (page.blocks || []).find((b) => b.id === s.block);
      const sec = typeof block?.title === "string" && block.title.trim() ? block.title.trim() : "";
      map[s.target] = { shown: s.value, ...(sec ? { where: sec } : {}) };
    }
    for (const v of pageValues(page)) map[v.target] = { shown: v.value, kind: v.kind, ...(v.options ? { options: v.options } : {}) };
  };
  for (const [id, r] of Object.entries(doc?.pages || {})) {
    if (r.page) add(r.page);
    if (r.sections?.made) add({ id, blocks: Object.values(r.sections.made) });
  }
  return map;
}
const editable = async () => editableFor((await structureNow()).doc);

/* The announcement strips among the pages the button can reach, as target prefixes
   ("page:<page>:<block>/"). A strip's switch and dates are values like any other, so the editor
   already holds them; the flag on its entries (editSource, editEntry) only tells the box which
   section is the strip, so the box can say whether the strip is on now, from those same values
   (src/client/edit.js). Read-only: the flag carries no state of its own, and saving is unchanged. */
export function stripPrefixes(doc) {
  const out = new Set();
  const add = (page) => {
    for (const b of page.blocks || []) if (b?.id && b.type === "announcement") out.add(`page:${page.id}:${b.id}/`);
  };
  for (const p of serverContent().render?.floor?.pages || []) add(p);
  for (const [id, r] of Object.entries(doc?.pages || {})) {
    if (r.page) add(r.page);
    if (r.sections?.made) add({ id, blocks: Object.values(r.sections.made) });
  }
  return out;
}
const isStrip = (prefixes, target) => [...prefixes].some((p) => target.startsWith(p));

async function saved() {
  return new Map((await many("SELECT target, value, edited_name, edited_at FROM content_edits")).map((r) => [r.target, r]));
}

/* What visitors are shown for a place: the published revision's words, or the build's before any revision.
   A revision that cannot be read counts as none, so a fault says "waiting" rather than "on the site": a failed
   read is not a confirmed "nothing published" (T14-24) — the live words are then unknown, never the build's,
   so a saved row whose words happen to equal the build's still reads as waiting instead of published. */
async function liveWords() {
  let r = null;
  try { r = await currentRevision(); } catch { return () => undefined; }
  return (target, e) => (r ? (r.edits[target] ?? original(e)) : e.shown);
}

function entry(target, e, row, live) {
  return {
    target,
    shown: e.shown,
    original: original(e),
    current: row ? row.value : e.shown,
    waiting: !!row && row.value !== live(target, e),
    ...(e.where ? { where: e.where } : {}),
    ...(e.kind ? { kind: e.kind, ...(e.options ? { options: e.options } : {}) } : {}),
    ...(row ? { by: row.edited_name, at: new Date(row.edited_at).toISOString() } : {}),
  };
}

/* Every word the button can reach from one page: the page's own blocks, then the menus, footer
   and lines every page shares. A retired section's words are not offered: the section is off the page, and Put Back
   returns them to the list with it. */
export async function editSource(pageId) {
  if (!PAGE_RE.test(String(pageId || ""))) throw new HttpError(400, "edit.page");
  const rows = await saved();
  const live = await liveWords();
  const { doc } = await structureNow();
  const own = `page:${pageId}:`;
  const retired = new Set(doc?.pages?.[pageId]?.sections?.retired || []);
  const strips = stripPrefixes(doc);
  const out = [];
  for (const [target, e] of Object.entries(editableFor(doc))) {
    if (target.startsWith(own) && retired.has(target.slice(own.length).split("/")[0])) continue;
    if (target.startsWith(own) || target.startsWith("site:") || target.startsWith("text:")) {
      const one = entry(target, e, rows.get(target), live);
      if (isStrip(strips, target)) one.strip = true;
      out.push(one);
    }
  }
  return out;
}

export async function editEntry(target) {
  const { doc } = await structureNow();
  const e = editableFor(doc)[target];
  if (!e) return null;
  const one = entry(target, e, (await saved()).get(target), await liveWords());
  if (isStrip(stripPrefixes(doc), target)) one.strip = true;
  return one;
}

/* How many saved edits the pages do not show yet. */
export async function waitingCount() {
  const map = await editable();
  const live = await liveWords();
  let n = 0;
  for (const [target, r] of await saved()) if (map[target] && live(target, map[target]) !== r.value) n++;
  return n;
}

/* The scope a save of one target takes. A save publishes at once, so the targets that
   change what visitors can reach are the publish scope's, not the edit scope's
   (docs/DECISIONS.md: site.publish holds "anything that changes what visitors can
   reach"):
     - a site: target whose last step is a link (href) or a switch (enabled) — the menu,
       the header action, the support line and the footer are on every page, and their
       destinations and the support line's switch decide what a visitor can reach;
     - a block's own switch and showing dates (enabled / startsOn / endsOn at the block's
       top level) — what puts a live block on or takes it off;
     - every target in a ribbons block — the structured ribbons change is already the
       publish scope's (structure.mjs, scopeFor), and the same fields saved word by word
       are the same change.
   Words stay the edit scope's, on a page and in the site furniture alike: a menu
   entry's name or the footer's own text changes what a page says, not what a visitor
   can reach. A target the map does not hold is the edit scope's answer: saveEdit
   refuses it on its own ground. */
export function editScopeFor(target, doc) {
  const t = parseTarget(target);
  if (!t) return "site.edit";
  if (t.kind === "site") {
    const last = target.split("/").pop();
    return last === "href" || last === "enabled" ? "site.publish" : "site.edit";
  }
  if (t.kind !== "page") return "site.edit";
  const { page: pageId, block: blockId, path } = t;
  if (path.length === 1 && ["enabled", "startsOn", "endsOn"].includes(path[0])) return "site.publish";
  const blocksOf = (page) => page?.blocks || [];
  const pages = [...(serverContent().render?.floor?.pages || [])];
  for (const [id, r] of Object.entries(doc?.pages || {})) {
    if (r.page) pages.push(r.page);
    if (r.sections?.made) pages.push({ id, blocks: Object.values(r.sections.made) });
  }
  const block = pages.filter((p) => p.id === pageId).flatMap(blocksOf).find((b) => b.id === blockId);
  return block?.type === "ribbons" ? "site.publish" : "site.edit";
}

export async function editScope(target) {
  return editScopeFor(target, (await structureNow()).doc);
}

/* Save one edit. expected is the words the editor started from: if someone else saved in between,
   this refuses (409) and says what is there now, rather than overwrite it unseen. */
/* What is wrong with a value for one place, as a code, or null: a value that is not a word is checked by its kind
   (a link https or on this site, a photo from the library, a choice from its list; src/shared/edits.mjs). */
export function problemFor(target, e, value) {
  return e.kind
    ? valueProblem(e.kind, value, { options: e.options || (e.kind === "icon" ? ICONS : []), media: new Set((serverContent().media?.items || []).map((m) => m.id)) })
    : editProblem(target, value, original(e));
}

export async function saveEdit(who, { target, expected, value } = {}) {
  const e = (await editable())[String(target || "")];
  if (!e) throw new HttpError(400, "edit.target");
  if (typeof expected !== "string") throw new HttpError(400, "edit.value");
  const problem = problemFor(target, e, value);
  if (problem) throw new HttpError(422, problem);
  const words = value.trim();
  return tx(async (t) => {
    /* One target, one save at a time (T14-M21): SELECT ... FOR UPDATE locks nothing when the row does not
       exist yet, so two first saves of a place could both pass the expected check and the second upsert
       overwrote the first while recording the build's words as its previous. The advisory lock is held to
       the end of this transaction and is keyed by the target, so the second save waits, then reads the
       row the first one wrote and is refused (409) against those words, as the contract promises. */
    await t.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`content_edit:${target}`]);
    const row = await t.one("SELECT value FROM content_edits WHERE target = $1 FOR UPDATE", [target]);
    const current = row ? row.value : e.shown;
    if (expected !== current) throw new HttpError(409, "edit.conflict", { current });
    if (words === current) return { changed: false };
    await t.query(
      `INSERT INTO content_edits (target, value, previous, edited_by, edited_name) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (target) DO UPDATE SET value = EXCLUDED.value, previous = content_edits.value,
         edited_by = EXCLUDED.edited_by, edited_name = EXCLUDED.edited_name, edited_at = now()`,
      [target, words, current, who.sub, who.name]);
    await t.query(
      "INSERT INTO content_edit_history (target, value, previous, edited_by, edited_name) VALUES ($1, $2, $3, $4, $5)",
      [target, words, current, who.sub, who.name]);
    return { changed: true };
  });
}

export const HISTORY_LIMIT = 50;

/* Every version saved for one place, newest first, with who saved it. The newest is what the
   place holds now. Older than the newest HISTORY_LIMIT are kept but not listed. */
export async function editHistory(target) {
  const e = (await editable())[String(target || "")];
  if (!e) throw new HttpError(400, "edit.target");
  const rows = await many(
    "SELECT id, value, edited_name, edited_at FROM content_edit_history WHERE target = $1 ORDER BY id DESC LIMIT $2",
    [target, HISTORY_LIMIT]);
  return {
    target,
    original: original(e),
    versions: rows.map((r) => ({ id: String(r.id), value: r.value, by: r.edited_name, at: new Date(r.edited_at).toISOString() })),
  };
}

/* The edits a map's pages already show, every saved row over them, and nothing that equals its floor.
   Beside each edit, the floor it stands on — the words the files held for it in this map — which the
   edits file records and a build checks before laying the file over the files. */
async function editsAndFloors(map) {
  const edits = {}, floors = {};
  for (const [target, e] of Object.entries(map)) if (e.floor !== undefined) { edits[target] = e.shown; floors[target] = e.floor; }
  for (const [target, r] of await saved()) if (map[target]) { edits[target] = r.value; floors[target] = original(map[target]); }
  for (const [target, words] of Object.entries(edits)) if (words === original(map[target])) { delete edits[target]; delete floors[target]; }
  const sorted = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
  return { edits: sorted(edits), floors: sorted(floors) };
}

async function editsOver(map) {
  return (await editsAndFloors(map)).edits;
}

/* The file a publish needs, as the build reads it. Only the build's own pages: a build knows nothing of a page made on
   the staff page, which lives in the published revision. */
export async function editsFile() {
  const { edits, floors } = await editsAndFloors(buildMap());
  return { schema: EDITS_SCHEMA, edits, floors };
}

/* Every saved word the published revision carries, the words of pages made on the staff page included. */
export const revisionEdits = (doc) => editsOver(editableFor(doc));
