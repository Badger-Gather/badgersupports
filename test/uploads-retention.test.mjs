/* The two retention fixes Nicholas approved on 27 December 2026, from the operational
   reviews of that date: an upload stays claimable for the form draft's seven days (it was
   one, so a resumed draft lost its file at Send), and Public's byte copy of a delivered
   file is cleared thirty days after Connect confirmed delivery — never before, and never
   for a file whose delivery is not confirmed, however old it is. The fixture receiver and
   the upload/submit path follow test/pdf-delivery.test.mjs; nobody here is a real person.
   The vehicle is the staff application's resume: retention is form-agnostic, and the
   letter form these tests once drove is retired, so it takes no new uploads. */

import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { useConnect } from "../netlify/lib/connect.mjs";
import { freshServer, post, ORIGIN } from "./helpers.mjs";
import { handle } from "../netlify/lib/router.mjs";
import { one, q } from "../netlify/lib/db.mjs";
import { deliverOnce, deliveriesSettled } from "../netlify/lib/deliver.mjs";

const STAFF = "staff-application";
const STAFF_VERSION = String(JSON.parse(fs.readFileSync(new URL("../content/forms/staff-application.json", import.meta.url))).version);
function staffAnswers(over = {}) {
  return {
    _form: STAFF, _version: STAFF_VERSION,
    eligibility: "yes", ai_use: "yes", ready: "yes",
    email: "river@example.org", name: "River Example", semesters: "s3", phone: "555-0199",
    about: "A made-up applicant.", campus_resource: "A made-up answer.",
    workflow: ["long_term"], facilitating: "unsure", skills_programs: ["plan_events", "deliver_workshops"],
    "directorate_rank.programs": "1", "directorate_rank.engagement": "2", "directorate_rank.wellness_support": "3", "directorate_rank.business_development": "4",
    experience: "Made-up experience.", interest: "Made-up interest.",
    meeting_hours: "yes", total_hours: "8", commitments: "Made-up commitments.",
    portfolio: "https://example.org/work\nhttps://example.org/more",
    ai_use_final: "yes",
    ...over,
  };
}

const pdf = () => Buffer.from("%PDF-1.4\n% fictional retention verification, one small file\n");
const digest = (b) => crypto.createHash("sha256").update(b).digest("hex");

/* A Connect receiver that can be up or down; up, it reconstructs each file from its pieces
   and checks the digest, as the real one does. */
function receiver({ down = false } = {}) {
  const submissions = new Map(), parts = new Map(), complete = new Map();
  const cfg = { url: "https://connect.example.org", keyId: "retention-fixture", secret: "fictional-service-key-for-retention-only-0001", ssoSecret: "fictional-sso-secret-for-retention-only-0001", fetch: async (_url, init) => {
    if (down) throw new TypeError("fixture offline");
    const b = JSON.parse(init.body);
    let out;
    if (b.action === "publicFormIngest") {
      const saved = submissions.get(b.ref); if (!saved) submissions.set(b.ref, b);
      out = { ok: true, ref: b.ref, stored: saved ? "already" : "new", files: ((saved || b).files || []).map((f) => f.fileId) };
    } else {
      const key = `${b.ref}/${b.fileId}`;
      const f = submissions.get(b.ref)?.files.find((x) => x.fileId === b.fileId);
      assert.ok(f, "only accepted files are transferred");
      const pieces = parts.get(key) || new Map(); parts.set(key, pieces);
      pieces.set(b.piece, Buffer.from(b.data, "base64"));
      const wanted = Array.from({ length: b.pieces }, (_, i) => i).filter((i) => !pieces.has(i));
      if (!wanted.length) {
        const bytes = Buffer.concat(Array.from({ length: b.pieces }, (_, i) => pieces.get(i)));
        assert.equal(bytes.length, f.bytes); assert.equal(digest(bytes), f.sha256);
        complete.set(key, bytes);
      }
      out = { ok: true, ref: b.ref, fileId: b.fileId, complete: complete.has(key), ...(wanted.length ? { wanted } : {}) };
    }
    return { json: async () => out };
  } };
  return { cfg, complete };
}

test.afterEach(() => useConnect(null));

async function uploadResume(bytes, ip) {
  await q("INSERT INTO form_state (form_key, state, changed_by) VALUES ('staff-application', 'open', 'fixture') ON CONFLICT (form_key) DO UPDATE SET state = 'open'");
  /* The shipped settings close this form's window on 18 December 2026; the fixture holds
     it open with a blank window, as test/backup-workbook.test.mjs holds its forms. */
  await q("INSERT INTO form_settings (form_key, version, settings, changed_by) VALUES ('staff-application', 1, $1::jsonb, 'fixture') ON CONFLICT (form_key) DO UPDATE SET settings = $1::jsonb",
    [JSON.stringify({ opensAt: "", closesAt: "", deadline: "", googleFormUrl: "" })]);
  const upload = await handle(new Request(`${ORIGIN}/api/forms/staff-application/files?q=resume`, { method: "POST", headers: { "content-type": "application/pdf", origin: ORIGIN, "x-file-name": "synthetic.pdf", accept: "application/json" }, body: bytes }), { ip });
  const { fileId } = await upload.json(); assert.ok(fileId);
  return fileId;
}

const submitApplication = (fileId, ip, idem) => handle(post("/api/forms/staff-application/submit", staffAnswers({ _idempotency: idem, resume: fileId })), { ip });

/* An uploaded, submitted application whose delivery has not happened (no Connect set up):
   the submission is saved and the file claimed, with its bytes here. */
async function waitingApplication(bytes, ip, idem) {
  await freshServer(); useConnect(null);
  const fileId = await uploadResume(bytes, ip);
  const send = await submitApplication(fileId, ip, idem);
  assert.equal(send.status, 200); await deliveriesSettled();
  return { fileId, ref: (await send.json()).ref };
}

const row = (fileId) => one("SELECT file_id, name, bytes, sha256, data, submission_id, delivered_at FROM uploads WHERE file_id = $1", [fileId]);
const asBytes = (data) => (data == null ? null : Buffer.from(data));

test("an upload is claimable on day six, and refused as missing on day eight", async () => {
  const bytes = pdf();
  await freshServer(); useConnect(null);
  const six = await uploadResume(bytes, "192.0.2.110");
  await q("UPDATE uploads SET created_at = now() - interval '6 days' WHERE file_id = $1", [six]);
  const okSend = await submitApplication(six, "192.0.2.110", "retention-day-six");
  assert.equal(okSend.status, 200);
  assert.ok((await row(six)).submission_id, "the day-six file was claimed");

  await freshServer(); useConnect(null);
  const eight = await uploadResume(bytes, "192.0.2.111");
  await q("UPDATE uploads SET created_at = now() - interval '8 days' WHERE file_id = $1", [eight]);
  const lateSend = await submitApplication(eight, "192.0.2.111", "retention-day-eight");
  assert.equal(lateSend.status, 422);
  assert.equal((await lateSend.json()).errors?.resume, "file-missing");
  assert.equal((await row(eight)).submission_id, null, "the day-eight file was not claimed");
});

test("the arriving-upload sweep keeps a six-day upload and deletes an eight-day one", async () => {
  await freshServer(); useConnect(null);
  const old = await uploadResume(pdf(), "192.0.2.112");
  await q("UPDATE uploads SET created_at = now() - interval '8 days' WHERE file_id = $1", [old]);
  const fresh = await uploadResume(pdf(), "192.0.2.112");
  assert.equal(await one("SELECT file_id FROM uploads WHERE file_id = $1", [old]), null, "eight days unclaimed is swept");
  assert.ok(await row(fresh), "the arriving upload stands");
  await q("UPDATE uploads SET created_at = now() - interval '6 days' WHERE file_id = $1", [fresh]);
  const third = await uploadResume(pdf(), "192.0.2.112");
  assert.ok(await row(fresh), "six days unclaimed survives the sweep");
  assert.ok(await row(third));
});

test("a delivered file's bytes are cleared thirty days after confirmed delivery; its record stays", async () => {
  const bytes = pdf();
  const { fileId, ref } = await waitingApplication(bytes, "192.0.2.113", "retention-clear-31");
  const remote = receiver(); useConnect(remote.cfg);
  assert.equal((await deliverOnce()).sent, 1);
  assert.deepEqual(remote.complete.get(`${ref}/${fileId}`), bytes);
  const before = await row(fileId);
  assert.ok(before.delivered_at); assert.deepEqual(asBytes(before.data), bytes);
  await q("UPDATE uploads SET delivered_at = now() - interval '31 days' WHERE file_id = $1", [fileId]);
  await deliverOnce(); /* a later wake runs the sweep; there is nothing left to send */
  const after = await row(fileId);
  assert.equal(after.data, null, "the byte copy is gone");
  assert.equal(after.name, before.name); assert.equal(after.bytes, before.bytes);
  assert.equal(after.sha256, before.sha256); assert.ok(after.delivered_at, "the delivery stamp stays");
  assert.ok(after.submission_id, "the row still belongs to its submission");
});

test("a delivered file's bytes are untouched at twenty-nine days", async () => {
  const bytes = pdf();
  const { fileId } = await waitingApplication(bytes, "192.0.2.114", "retention-keep-29");
  useConnect(receiver().cfg);
  assert.equal((await deliverOnce()).sent, 1);
  await q("UPDATE uploads SET delivered_at = now() - interval '29 days' WHERE file_id = $1", [fileId]);
  await deliverOnce();
  assert.deepEqual(asBytes((await row(fileId)).data), bytes, "inside the thirty days, the copy stays whole");
});

test("while any file of a submission is undelivered, no file of it is cleared", async () => {
  const bytes = pdf();
  const { fileId } = await waitingApplication(bytes, "192.0.2.117", "retention-mixed");
  useConnect(receiver().cfg);
  assert.equal((await deliverOnce()).sent, 1);
  const sub = (await row(fileId)).submission_id;
  /* A second file on the same submission that has not been delivered: a state the
     delivery code cannot produce today (delivery stamps a submission's files together),
     built by hand so the sweep's own guard, not that fact, is what protects the first
     file — a retry of this submission would read both files' bytes before sending. */
  await q(`INSERT INTO uploads (file_id, form_key, question, name, type, bytes, sha256, data, submission_id, claimed_at)
           VALUES ('retention-mixed-sibling', 'staff-application', 'resume', 'synthetic.pdf', 'application/pdf', $1, $2, $3, $4, now())`,
    [bytes.length, digest(bytes), bytes, sub]);
  await q("UPDATE uploads SET delivered_at = now() - interval '31 days' WHERE file_id = $1", [fileId]);
  await deliverOnce();
  assert.deepEqual(asBytes((await row(fileId)).data), bytes, "the delivered file keeps its bytes while its sibling waits");
  await q("UPDATE uploads SET delivered_at = now() - interval '31 days' WHERE file_id = 'retention-mixed-sibling'");
  await deliverOnce();
  assert.equal((await row(fileId)).data, null, "with every file delivered and aged, the bytes clear");
  assert.equal((await row("retention-mixed-sibling")).data, null);
});

test("an undelivered file is never cleared, however old it is", async () => {
  const bytes = pdf();
  const { fileId } = await waitingApplication(bytes, "192.0.2.115", "retention-undelivered");
  await q("UPDATE uploads SET created_at = now() - interval '90 days' WHERE file_id = $1", [fileId]);
  await deliverOnce(); /* no Connect set up: the sweep wakes, the file still waits */
  const kept = await row(fileId);
  assert.equal(kept.delivered_at, null);
  assert.deepEqual(asBytes(kept.data), bytes);
});

test("a failed delivery retried after the clearing age still sends the real bytes", async () => {
  const bytes = pdf();
  const { fileId, ref } = await waitingApplication(bytes, "192.0.2.116", "retention-failed-retry");
  useConnect(receiver({ down: true }).cfg);
  assert.equal((await deliverOnce()).failed, 1);
  await q("UPDATE uploads SET created_at = now() - interval '40 days' WHERE file_id = $1", [fileId]);
  assert.equal((await deliverOnce({ force: true })).failed, 1, "still down: the retry fails again");
  const kept = await row(fileId);
  assert.equal(kept.delivered_at, null, "no delivery was ever confirmed");
  assert.deepEqual(asBytes(kept.data), bytes, "the sweep never touched the unconfirmed file");
  const remote = receiver(); useConnect(remote.cfg);
  assert.equal((await deliverOnce({ force: true })).sent, 1);
  assert.deepEqual(remote.complete.get(`${ref}/${fileId}`), bytes, "the retry sent the real bytes");
  assert.ok((await row(fileId)).delivered_at);
});
