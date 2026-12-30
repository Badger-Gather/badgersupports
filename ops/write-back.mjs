import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import { isDirect } from "./direct.mjs";
/* The write-back: a publish step, run in the site's own folder before the build.
 *
 *   node ops/write-back.mjs                 # read content/records.json, write its records in
 *   node ops/write-back.mjs FILE            # read the records file at FILE instead
 *
 * The records file is downloaded from the staff page (Words part, "Download the Records
 * File"; netlify/lib/structure.mjs, recordsFile) and saved as content/records.json. It holds
 * the records the staff page has saved — the site's settings, the feeling check-in's set,
 * rooms' words and photos, whole Hub events — and this writes each into the file that holds
 * it (src/shared/records.mjs says how), so the files are again a true copy of the site the
 * staff page holds, and stay the recovery copy they are meant to be.
 *
 * It stops loudly rather than leave a file silently stale: a record that cannot be written
 * (named by src/shared/records.mjs), a merged record the build's own checks refuse, or a file
 * that does not hold its record after writing each end the run with the record named, and the
 * records file is kept so the step can be run again. Nothing is written until every record
 * has passed. On success the records file is removed: it has done its carrying, and a build
 * that still finds one standing refuses it (ops/build.mjs), so a publish can never be made
 * from files the write-back did not reach.
 */

import { applyRecords, writeBackProblems, staleRecords, sameJson } from "../src/shared/records.mjs";
import { SETTING_CHECKS, cleanHubEvent, cleanRibbons } from "../src/shared/structure.mjs";
import { placeProblems } from "../src/render/places.mjs";
import { hubEventProblems } from "../src/render/hubevents.mjs";
import { finish } from "./finish.mjs";
import { replaceFilesSync } from "./atomic-write.mjs";

export const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");

const readJson = (root, rel) => JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));
const readRaw = (root, rel) => fs.readFileSync(path.join(root, rel), "utf8");

/* The content files as one tree of records: { site, mood, hub, places, placeFiles, raws }, where
   raws holds each file's own text, so a write-back keeps the shape the file already has. */
export function readTree(root = ROOT) {
  const places = {}, placeFiles = {}, placeRaws = {};
  for (const f of fs.readdirSync(path.join(root, "content/places")).filter((x) => x.endsWith(".json")).sort()) {
    const rec = readJson(root, `content/places/${f}`);
    places[rec.id] = rec;
    placeFiles[rec.id] = f;
    placeRaws[rec.id] = readRaw(root, `content/places/${f}`);
  }
  return {
    site: readJson(root, "content/site.json"), mood: readJson(root, "content/widgets/mood.json"),
    hub: readJson(root, "content/hub-events.json"), places, placeFiles,
    ribbonPage: fs.existsSync(path.join(root, "content/pages/ribbons.json")) ? readJson(root, "content/pages/ribbons.json") : null,
    raws: { site: readRaw(root, "content/site.json"), mood: readRaw(root, "content/widgets/mood.json"), hub: readRaw(root, "content/hub-events.json"), places: placeRaws, ribbonPage: fs.existsSync(path.join(root, "content/pages/ribbons.json")) ? readRaw(root, "content/pages/ribbons.json") : "" },
  };
}

/* A record written back in the shape its file already has: spread over lines or on one line,
   at the file's own indent, with the file's own way of writing characters outside plain ASCII
   (escaped as \uXXXX, or as themselves), and its ending kept. A write-back changes the records
   it names; it does not re-dress the file around them, so a publish's difference shows the
   records that moved and nothing else. */
export function stringifyLike(raw, value) {
  const lines = String(raw).replace(/\n$/, "").split("\n");
  let out = JSON.stringify(value);
  if (lines.length > 1) {
    const indent = lines.slice(1).map((l) => l.match(/^ +/)?.[0].length).find((n) => n) || 2;
    out = JSON.stringify(value, null, indent);
  }
  if (/\\u[0-9a-fA-F]{4}/.test(raw)) out = out.replace(/[^\x00-\x7f]/g, (ch) => {
    const cp = ch.codePointAt(0);
    if (cp > 0xffff) { const v = cp - 0x10000; return `\\u${(0xd800 + (v >> 10)).toString(16).padStart(4, "0")}\\u${(0xdc00 + (v & 0x3ff)).toString(16).padStart(4, "0")}`; }
    return `\\u${cp.toString(16).padStart(4, "0")}`;
  });
  return String(raw).endsWith("\n") ? `${out}\n` : out;
}

/* The photo library's ids, the set a record's photos are checked against. */
export function mediaIds(root = ROOT) {
  try { return new Set((readJson(root, "media/manifest.json").items || []).map((m) => m.id)); }
  catch { return new Set(); }
}

const stop = (problems) => Object.assign(new Error(problems.join("\n")), { problems });

/* Write the records file at `file` (default content/records.json under `root`) into the files.
   Returns { written, records }: the files written and the records carried. Throws an Error
   whose message names every problem when any record cannot be written or verified. */
/* Leave an unproved external bundle standing where the build looks, without
   destroying a different bundle already standing there (P19-11). Returns
   "copied" when the bundle now stands at standingPath (or already did,
   identical) — proved by reading the standing file back — "copy-failed"
   when the copy did not land (Q-3280: a failed copy was once swallowed and
   reported as "copied"), and "different-preserved" when a different bundle
   stands there and was left unchanged. */
export function preserveStandingBundle(bundlePath, standingPath, bundleText) {
  if (fs.existsSync(standingPath) && fs.readFileSync(standingPath, "utf8") !== bundleText) return "different-preserved";
  try { fs.copyFileSync(bundlePath, standingPath); } catch { return "copy-failed"; }
  try { if (fs.readFileSync(standingPath, "utf8") !== bundleText) return "copy-failed"; }
  catch { return "copy-failed"; }
  return "copied";
}

export function writeBack({ root = ROOT, file = null, log = () => {} } = {}) {
  const bundlePath = file || path.join(root, "content/records.json");
  const shown = path.relative(root, bundlePath) || bundlePath;
  if (!fs.existsSync(bundlePath)) throw new Error(`there is no records file at ${shown} — download it from the staff page first (Words part, "Download the Records File") and save it there.`);
  let bundle;
  let bundleText;
  try { bundleText = fs.readFileSync(bundlePath, "utf8"); bundle = JSON.parse(bundleText); }
  catch (e) { throw new Error(`the records file at ${shown} cannot be read: ${e.message}`); }

  const before = readTree(root);
  const media = mediaIds(root);
  const problems = writeBackProblems(before, bundle, { media, places: before.places });
  if (problems.length) throw stop(problems.map((p) => `cannot write back: ${p}`));

  /* The records are written as their checked selves — the settings and the feeling set through
     the checks a save runs, each event through cleanHubEvent — never as the file happened to
     spell them, so what stands in the recovery files is exactly what the site would draw. The
     checks have just passed above, so none of these can refuse here. */
  const checked = { ...bundle };
  if (bundle.settings) { const s = {}; for (const k of Object.keys(bundle.settings)) s[k] = SETTING_CHECKS[k](bundle.settings[k]); checked.settings = s; }
  if (bundle.mood) checked.mood = SETTING_CHECKS.moodCheckin(bundle.mood);
  if (bundle.events) { const ev = {}; for (const [id, rec] of Object.entries(bundle.events)) ev[id] = cleanHubEvent(rec, { media, places: before.places }); checked.events = ev; }
  if (bundle.ribbons) checked.ribbons = cleanRibbons(bundle.ribbons);
  bundle = checked;

  const merged = applyRecords(before, bundle);

  /* The merged records are held to the build's own checks before anything is written, so a
     record the build would refuse stops the write-back, not the publish. */
  const refused = [];
  if (bundle.rooms) for (const id of Object.keys(bundle.rooms)) for (const p of placeProblems(merged.places[id], { media, production: false })) refused.push(`room "${id}": ${p}`);
  if (bundle.events) for (const id of Object.keys(bundle.events)) {
    const rec = merged.hub.events.find((e) => e.id === id);
    for (const p of hubEventProblems(rec, { media, places: merged.places, production: false })) refused.push(`event "${id}": ${p}`);
  }
  if (refused.length) throw stop(refused.map((p) => `the build's checks refuse the written record: ${p}`));

  /* Every target's complete new content is staged first and the files are replaced
     together (ops/atomic-write.mjs): a write that fails part-way leaves each target
     holding its previous content — never a truncated or half-updated recovery file —
     so the write-back can simply be run again. */
  const targets = [];
  const put = (rel, obj, raw) => targets.push({ file: path.join(root, rel), rel, data: stringifyLike(raw, obj) });
  if (bundle.settings) put("content/site.json", merged.site, before.raws.site);
  if (bundle.mood) put("content/widgets/mood.json", merged.mood, before.raws.mood);
  if (bundle.events) put("content/hub-events.json", merged.hub, before.raws.hub);
  if (bundle.ribbons) put("content/pages/ribbons.json", merged.ribbonPage, before.raws.ribbonPage);
  if (bundle.rooms) for (const id of Object.keys(bundle.rooms)) put(`content/places/${before.placeFiles[id]}`, merged.places[id], before.raws.places[id]);
  replaceFilesSync(targets);
  const written = targets.map((t) => t.rel);

  /* Read back and prove it: every record now stands in its file as the bundle holds it, and
     nothing the bundle does not name has moved — the settings' other words, the mood file's
     other lines, the events file's own words and its untouched records. */
  const after = readTree(root);
  const verify = staleRecords(after, bundle, { media, places: after.places }).map((s) => `${s.label}: the file does not hold the saved record after writing`);
  if (bundle.settings) {
    const strip = (site) => { const c = structuredClone(site); for (const k of Object.keys(bundle.settings)) { if (k === "accessibilityEmail") { if (c.footer) delete c.footer.accessibilityEmail; } else delete c[k]; } return c; };
    if (!sameJson(strip(after.site), strip(before.site))) verify.push("content/site.json: something outside the saved settings changed while writing");
  }
  if (bundle.mood) {
    const strip = (m) => { const c = { ...m }; delete c.moods; return c; };
    if (!sameJson(strip(after.mood), strip(before.mood))) verify.push("content/widgets/mood.json: something outside the feeling check-in's set changed while writing");
  }
  if (bundle.events) {
    const kept = (hub) => (hub.events || []).filter((e) => !(e.id in bundle.events));
    if (after.hub.about !== before.hub.about || after.hub.schema !== before.hub.schema || !sameJson(kept(after.hub), kept(before.hub))) verify.push("content/hub-events.json: something outside the saved events changed while writing");
  }
  if (bundle.ribbons) {
    const strip = (page) => { const c = structuredClone(page); c.blocks = (c.blocks || []).filter((b) => b.type !== "ribbons"); return c; };
    if (!sameJson(strip(after.ribbonPage), strip(before.ribbonPage))) verify.push("content/pages/ribbons.json: something outside the ribbons block changed while writing");
  }
  const standingPath = path.join(root, "content/records.json");
  const external = path.resolve(bundlePath) !== path.resolve(standingPath);
  if (verify.length) {
    /* The build's standing check looks only in content/ (recordsStandingProblems below),
       so an external records file whose write-back wrote files it could not prove would
       be invisible to it. Leave the bundle standing where the build looks, so the next
       build refuses instead of publishing over unproved files. A different bundle
       already standing there is never overwritten: it is preserved and both paths
       are named, so the displaced bundle keeps a recovery path (P19-11). */
    let kept = `The files listed were written (${written.join(", ")}); the records file at ${shown} was kept, so the write-back can be run again.`;
    if (external) {
      const preserved = preserveStandingBundle(bundlePath, standingPath, bundleText);
      if (preserved === "different-preserved") kept = `The files listed were written (${written.join(", ")}); a different records bundle already stands at content/records.json and was left unchanged, and the records file at ${shown} was kept too, so neither bundle is lost and the write-back can be run again once one bundle is chosen.`;
      if (preserved === "copy-failed") kept = `The files listed were written (${written.join(", ")}); the records file at ${shown} was kept, but it could not be copied to content/records.json where the build looks, so the build will not refuse on these unproved files — run the write-back again from content/records.json, or place the file there, before building.`;
    }
    throw stop([...verify.map((p) => `written, but not proved: ${p}`), kept]);
  }

  /* A standing copy left by an earlier unproved write-back of this same bundle has now
     been proved; take it out with the bundle itself. */
  if (external && fs.existsSync(standingPath) && fs.readFileSync(standingPath, "utf8") === bundleText) fs.rmSync(standingPath);
  fs.rmSync(bundlePath);
  const records = [
    ...(bundle.settings ? ["the site settings"] : []),
    ...(bundle.mood ? ["the feeling check-in's set"] : []),
    ...Object.keys(bundle.rooms || {}).map((id) => `room "${id}"`),
    ...Object.keys(bundle.events || {}).map((id) => `event "${id}"`),
    ...(bundle.ribbons ? ["the ribbons"] : []),
  ];
  for (const rel of written) log(`wrote ${rel}`);
  log(`Write-back done: ${records.length ? records.join(", ") : "no records"} now stand in the files, and ${shown} was removed.`);
  return { written, records };
}

/* What a build says about a records file still standing: nothing when there is none;
   otherwise the reasons it must not be built over — the records the files do not hold
   (the write-back was skipped), or the file itself left standing after its write-back.
   The build asks about the standing content/records.json; a caller that ran a write-back
   from an external FILE names that file too, so a bundle outside content/ is checked
   against the files instead of being invisible here. */
export function recordsStandingProblems(root = ROOT, bundleFile = null) {
  const standing = path.join(root, "content/records.json");
  const paths = [standing];
  if (bundleFile) { const abs = path.resolve(bundleFile); if (abs !== path.resolve(standing)) paths.push(abs); }
  const problems = [];
  for (const p of paths) {
    if (!fs.existsSync(p)) continue;
    const shown = p === standing ? "content/records.json" : (path.relative(root, p) || p);
    let bundle;
    try { bundle = JSON.parse(fs.readFileSync(p, "utf8")); }
    catch { problems.push(`${shown} cannot be read — run node ops/write-back.mjs to write its records into the files, or take the file out.`); continue; }
    const files = readTree(root);
    const stale = staleRecords(files, bundle, { media: mediaIds(root), places: files.places });
    if (!stale.length) problems.push(`${shown} is still in the site, but its records already stand in the files — take it out (a finished write-back removes it) and build again.`);
    else problems.push(`${shown}: the files do not hold ${stale.length === 1 ? "this saved record" : `these ${stale.length} saved records`}: ${stale.map((s) => s.label).join(", ")}. Run node ops/write-back.mjs to write them into the files before building, or this publish leaves the files stale.`);
  }
  return problems;
}

if (isDirect(import.meta.url)) {
  const arg = process.argv[2];
  let code = 0;
  try {
    writeBack({ file: arg ? path.resolve(arg) : null, log: (line) => console.log(line) });
  } catch (e) {
    console.error("WRITE-BACK STOPPED:");
    console.error(e.message);
    code = 1;
  }
  finish(code);
}
