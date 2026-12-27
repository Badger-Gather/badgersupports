/* Q-1490 — the PR #14 netlify singles (round-3 verdicts, 16 Dec 2026):
 *   T14-1  db.mjs migration discovery dropped flat <number>_<slug>.sql files;
 *   T14-2  http.mjs media types compared by prefix, not exactly;
 *   T14-4  router.mjs sign-in quotes carried a 60s edge cache on top of the function's
 *          own five-minute held list, against the route's "never cached at the edge";
 *   T14-10 answers.mjs latestReceipts read a 'sent' ingest row with an undelivered PDF
 *          as 'sent', where deliveryCounts reads the same case as 'pending';
 *   T14-16 files.mjs fileRecords claimed uploads of any age — the one-day expiry ran
 *          only as a cleanup inside storeFile;
 *   T14-34 pages.mjs the trailing-slash redirect built its Location from the raw path,
 *          so a path starting with two slashes left the site (protocol-relative).
 * Every person and file here is fictional. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { freshServer, ORIGIN } from "./helpers.mjs";
import { migrationFiles, q, tx } from "../netlify/lib/db.mjs";
import { readBody, wantsJson, HttpError } from "../netlify/lib/http.mjs";
import { handle } from "../netlify/lib/router.mjs";
import { handlePage } from "../netlify/lib/pages.mjs";
import { latestReceipts, deliveryDetail } from "../netlify/lib/answers.mjs";
import { fileRecords } from "../netlify/lib/files.mjs";

const ip = (n = 1) => ({ ip: `203.0.113.${n}` });
const post = (headers, body) => new Request(ORIGIN + "/api/forms/x", { method: "POST", headers, body });

/* ------------------------------------------------------------------ T14-1 */

test("T14-1: migration discovery takes the flat .sql form Netlify takes, beside the folder form", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "q1490-migrations-"));
  fs.mkdirSync(path.join(dir, "001_alpha"));
  fs.writeFileSync(path.join(dir, "001_alpha", "migration.sql"), "SELECT 1;");
  fs.writeFileSync(path.join(dir, "002_beta.sql"), "SELECT 2;");
  fs.mkdirSync(path.join(dir, "notes"));
  fs.writeFileSync(path.join(dir, "notes", "migration.sql"), "not a migration");
  fs.writeFileSync(path.join(dir, "README.md"), "words");
  const found = migrationFiles(dir);
  assert.deepEqual(found.map((m) => m.name), ["001_alpha", "002_beta"]);
  assert.equal(fs.readFileSync(found[0].file, "utf8"), "SELECT 1;");
  assert.equal(fs.readFileSync(found[1].file, "utf8"), "SELECT 2;");
});

/* ------------------------------------------------------------------ T14-2 */

test("T14-2: a media type is the type itself, case-insensitively, parameters aside — never a prefix", async () => {
  const asJson = await readBody(post({ "content-type": "Application/JSON" }, JSON.stringify({ a: 1 })));
  assert.deepEqual(asJson, { a: 1 }, "Application/JSON is JSON");
  const withParams = await readBody(post({ "content-type": "application/json; charset=utf-8" }, JSON.stringify({ b: 2 })));
  assert.deepEqual(withParams, { b: 2 }, "parameters do not change the type");
  const form = await readBody(post({ "content-type": "application/x-www-form-urlencoded; charset=utf-8" }, "a=1"));
  assert.equal(form.get("a"), "1");
  await assert.rejects(
    readBody(post({ "content-type": "application/jsonx" }, "{}")),
    (e) => e instanceof HttpError && e.status === 415,
    "application/jsonx is not JSON",
  );
  await assert.rejects(
    readBody(post({ "content-type": "application/x-www-form-urlencodedx" }, "a=1")),
    (e) => e instanceof HttpError && e.status === 415,
    "a longer name that starts the same is not the form type",
  );
  assert.equal(wantsJson(post({ "content-type": "Application/JSON" }, "")), true);
  assert.equal(wantsJson(post({ "content-type": "application/jsonx" }, "")), false);
  assert.equal(wantsJson(new Request(ORIGIN + "/", { headers: { accept: "text/html, application/json;q=0.9" } })), true);
  assert.equal(wantsJson(new Request(ORIGIN + "/", { headers: { accept: "application/jsonx" } })), false);
});

/* ------------------------------------------------------------------ T14-4 */

test("T14-4: sign-in quotes are not cached at the edge", async () => {
  await freshServer();
  const r = await handle(new Request(ORIGIN + "/api/signin-quotes"), ip());
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.equal(r.headers.get("netlify-cdn-cache-control"), "no-store",
    "the function's own five-minute held list is the only expiry policy");
});

/* ------------------------------------------------------------------ T14-10 */

test("T14-10: a receipt whose PDFs have not been delivered reads pending, as the delivery counts read it", async () => {
  await freshServer();
  const sub = async (ref, delivered) => {
    const s = (await q(
      "INSERT INTO submissions (ref, form_key, form_version, idem_key, answers, anonymous) VALUES ($1, 'workshop-request', 1, $2, '{}'::jsonb, false) RETURNING id",
      [ref, `idem-${ref}`])).rows[0];
    await q("INSERT INTO outbox (kind, submission_id, dedupe_key, state) VALUES ('connect.ingest', $1, $2, 'sent')", [s.id, `ingest:${ref}`]);
    if (delivered !== null) {
      await q(
        `INSERT INTO uploads (file_id, form_key, question, name, type, bytes, sha256, submission_id, delivered_at)
         VALUES ($1, 'workshop-request', 'notes', 'notes.pdf', 'application/pdf', 4, 'x', $2, $3)`,
        [`f-${ref}`, s.id, delivered ? new Date().toISOString() : null]);
    }
    return s;
  };
  await sub("q1490-undelivered", false);
  await sub("q1490-delivered", true);
  await sub("q1490-nofiles", null);
  const r = await latestReceipts("workshop-request");
  const byRef = Object.fromEntries(r.items.map((i) => [i.ref, i.delivery]));
  assert.equal(byRef["q1490-undelivered"], "pending", "sent in the outbox, but its PDF has not arrived");
  assert.equal(byRef["q1490-delivered"], "sent");
  assert.equal(byRef["q1490-nofiles"], "sent");
});

/* ------------------------------------------------------------------ P19-57 */

test("P19-57: deliveryDetail applies its reference limit in SQL and returns the newest 50 references", async () => {
  await freshServer();
  for (let i = 1; i <= 55; i++) {
    const ref = `p1957-${String(i).padStart(2, "0")}`;
    const s = (await q(
      "INSERT INTO submissions (ref, form_key, form_version, idem_key, answers, anonymous, received_at) VALUES ($1, 'workshop-request', 1, $2, '{}'::jsonb, false, $3) RETURNING id",
      [ref, `idem-${ref}`, new Date(Date.parse("2026-12-01T00:00:00Z") + i * 60_000).toISOString()])).rows[0];
    await q("INSERT INTO outbox (kind, submission_id, dedupe_key, state) VALUES ('mail.notify', $1, $2, 'held')", [s.id, `notify:${ref}`]);
  }
  const r = await deliveryDetail("workshop-request");
  assert.equal(r.answers.length, 50, "the reference limit holds");
  assert.equal(r.answers[0].ref, "p1957-55", "newest first");
  assert.equal(r.answers.at(-1).ref, "p1957-06", "the five oldest references are the ones the limit leaves out");
  const src = fs.readFileSync(new URL("../netlify/lib/answers.mjs", import.meta.url), "utf8");
  const detail = src.slice(src.indexOf("export async function deliveryDetail"));
  assert.match(detail, /LIMIT \$2/, "the limit is in the SQL, not only in the in-memory cap");
  assert.match(detail, /\[key, DETAIL\]/, "bound to the DETAIL constant");
});

/* ------------------------------------------------------------------ T14-16 */

const DEF = { key: "recommendation-letter", sections: [{ questions: [{ id: "letter", type: "file" }] }] };
const insertUpload = (fileId, age) => q(
  `INSERT INTO uploads (file_id, form_key, question, name, type, bytes, sha256, created_at)
   VALUES ($1, 'recommendation-letter', 'letter', 'letter.pdf', 'application/pdf', 4, 'x', now() - $2::interval)`,
  [fileId, age]);

test("T14-16: a submission cannot claim an upload older than seven days", async () => {
  await freshServer();
  await insertUpload("q1490-fresh", "1 hour");
  await insertUpload("q1490-stale", "8 days");
  const fresh = await tx((t) => fileRecords(t, DEF, { letter: ["q1490-fresh"] }));
  assert.equal(fresh.answers.letter[0].fileId, "q1490-fresh", "a fresh upload claims as before");
  const stale = await tx((t) => fileRecords(t, DEF, { letter: ["q1490-stale"] }));
  assert.deepEqual(stale, { errors: { letter: "file-missing" } },
    "an expired upload is missing to Send, even when no later upload has swept it");
});

/* ------------------------------------------------------------------ T14-34 */

test("T14-34: the trailing-slash redirect never leaves the site", async () => {
  await freshServer();
  const attack = await handlePage(new Request(ORIGIN + "//evil.example/about"), { today: "2026-10-20", now: Date.parse("2026-10-20T12:00:00Z") });
  assert.equal(attack.status, 301);
  const loc = attack.headers.get("location");
  assert.ok(loc && loc.startsWith("/") && !loc.startsWith("//"), `location stays a path on this site, got ${loc}`);
  assert.equal(loc, "/evil.example/about/");
  const plain = await handlePage(new Request(ORIGIN + "/about"), { today: "2026-10-20", now: Date.parse("2026-10-20T12:00:00Z") });
  assert.equal(plain.status, 301);
  assert.equal(plain.headers.get("location"), "/about/", "an ordinary address keeps its ordinary redirect");
});
