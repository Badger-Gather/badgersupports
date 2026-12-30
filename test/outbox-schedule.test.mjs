/* The scheduled outbox run (netlify/functions/outbox.mjs; workflow audit PF-2): the timer that
   gives deliver.mjs's full pass its caller. Before it, runOutbox() was called by nothing in
   production — receipts, notices and the backup workbook could never send, and a failed ingest
   waited for an unrelated submission to retry it. Fixture only: a fake Connect, no schedule is
   registered, and no mail is sent. */

import test from "node:test";
import assert from "node:assert/strict";
import { freshServer, workshopAnswers, post } from "./helpers.mjs";
import { handle } from "../netlify/lib/router.mjs";
import { useConnect } from "../netlify/lib/connect.mjs";
import { useBackup } from "../netlify/lib/backup.mjs";
import { deliveriesSettled, runOutbox } from "../netlify/lib/deliver.mjs";
import { noteGet } from "../netlify/lib/published.mjs";
import { many, q } from "../netlify/lib/db.mjs";
import run, { config } from "../netlify/functions/outbox.mjs";

const ip = () => ({ ip: "198.51.100.9" });

test.afterEach(() => { useConnect(null); useBackup(null); delete process.env.RECEIPT_SENDER; });

test("the timer is fifteen minutes: the longest back-off plus one run stays inside thirty", () => {
  assert.equal(config.schedule, "*/15 * * * *");
});

test("a scheduled run sends what a submission left waiting, and the next run leaves the store alone", async () => {
  await freshServer();
  useConnect(null);
  useBackup(null);
  const calls = [];
  /* Submitted with nothing set up, so the ingest waits — the state PF-2 left every row in. */
  assert.equal((await handle(post("/api/forms/workshop-request/submit", workshopAnswers()), ip())).status, 200);
  await deliveriesSettled();
  assert.deepEqual((await many("SELECT state FROM outbox WHERE kind = 'connect.ingest'")).map((r) => r.state), ["pending"]);

  useConnect({
    url: "https://connect.example.test", keyId: "schedule-test-key", secret: "o".repeat(40), ssoSecret: "s".repeat(40),
    fetch: async (_url, init) => {
      const body = JSON.parse(init.body);
      calls.push(body.action);
      return { json: async () => ({ ok: true, ref: body.ref, stored: "new" }) };
    },
  });
  const res = await run(new Request("http://site.test/.netlify/functions/outbox"));
  assert.equal(res.status, 200);
  assert.deepEqual((await many("SELECT state FROM outbox WHERE kind = 'connect.ingest'")).map((r) => r.state), ["sent"],
    "the scheduled run delivered the waiting row with no submission and no person to ask");
  assert.deepEqual(calls, ["publicFormIngest"]);

  const again = await run(new Request("http://site.test/.netlify/functions/outbox"));
  assert.equal(again.status, 200);
  assert.deepEqual(calls, ["publicFormIngest"], "with nothing due, the next run asks Connect nothing");
});

test("a held row a run cannot claim does not keep the schedule awake (Q-3029)", async () => {
  await freshServer();
  process.env.RECEIPT_SENDER = "directors@badgersupports.org";
  useConnect({
    url: "https://connect.example.test", keyId: "schedule-test-key", secret: "o".repeat(40), ssoSecret: "s".repeat(40),
    fetch: async () => ({ json: async () => ({ ok: true }) }),
  });
  useBackup(null);
  /* A held row whose hold no run releases: claim() never takes 'held', and its next_at is
     its insertion time, already past. Before the fix the next-due note took that past time
     and every scheduled run woke; the note must now read nothing due. */
  await q("INSERT INTO outbox (kind, submission_id, dedupe_key, state, hold_reason, next_at) VALUES ('mail.receipt', NULL, 'q3029-held', 'held', 'test-hold', now() - interval '1 hour')");
  const first = await runOutbox();
  assert.equal(first.woke, true, "with no note yet, the first run checks the database and leaves one");
  const note = await noteGet("outbox-next");
  assert.equal(note.at, null, "the note names no due time: the held row does not count toward it");
  const second = await runOutbox();
  assert.equal(second.woke, false, "the next scheduled run answers from the note and does not wake");
  assert.deepEqual((await many("SELECT state FROM outbox WHERE dedupe_key = 'q3029-held'")).map((r) => r.state), ["held"],
    "the held row itself is untouched — only the note stopped counting it");
});
