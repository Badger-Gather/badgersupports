/* Refresh the legal blocks' stored fallback words from Connect's published documents.
 *
 * Legal text is edited only in Connect. Each legal block on a page (content/pages/*.json) carries a
 * stored copy of its document's words (`fallback`), drawn only while Connect has published nothing
 * for that document. This script replaces each stored copy with the words Connect has currently
 * published, so the copy matches what visitors normally read. Run it where the service configuration
 * is set (CONNECT_URL, PUBLIC_SITE_SERVICE_KEY_ID, PUBLIC_SITE_SERVICE_SECRET — environment only,
 * as for the forms and the build's Connect feed):
 *
 *   node ops/refresh-legal.mjs
 *
 * Without that configuration it refuses and changes nothing. A document Connect has not published
 * keeps its stored copy, and the run says so. The reply is checked the way the site checks it
 * (netlify/lib/legal.mjs): a document whose fingerprint does not match its words is dropped.
 */
import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import { call, serviceConfig } from "../netlify/lib/connect.mjs";
import { writeFileAtomicSync } from "./atomic-write.mjs";
import { legalDocuments } from "../netlify/lib/legal.mjs";

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const cfg = serviceConfig();
if (!cfg) {
  console.error("refresh-legal: the Connect service configuration is not set (CONNECT_URL, PUBLIC_SITE_SERVICE_KEY_ID, PUBLIC_SITE_SERVICE_SECRET), so no fallback was refreshed.");
  process.exit(1);
}
const docs = legalDocuments(await call(cfg, { action: "publicLegalDocuments" }));
const dir = path.join(ROOT, "content", "pages");
let changed = 0, standing = 0;
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json")).sort()) {
  const file = path.join(dir, f);
  const page = JSON.parse(fs.readFileSync(file, "utf8"));
  let touched = false;
  for (const b of page.blocks || []) {
    if (b?.type !== "legal") continue;
    const doc = docs[b.doc];
    if (!doc) { console.log(`${f}: ${b.doc} — Connect has published no such document; the stored copy stands.`); standing++; continue; }
    if (b.fallback === doc.words) { console.log(`${f}: ${b.doc} — already Connect's version ${doc.version}; nothing to do.`); continue; }
    b.fallback = doc.words;
    touched = true;
    console.log(`${f}: ${b.doc} — fallback refreshed to Connect's version ${doc.version}.`);
  }
  if (touched) { writeFileAtomicSync(file, JSON.stringify(page, null, 2) + "\n"); changed++; }
}
console.log(`refresh-legal: ${changed} page file(s) updated${standing ? `, ${standing} stored ${standing === 1 ? "copy" : "copies"} left standing` : ""}.`);
