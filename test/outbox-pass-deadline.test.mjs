/* Q-3244: the scheduled pass (runOutbox in netlify/lib/deliver.mjs) runs under one overall
   deadline. Each kind is handed the time remaining; a kind the deadline reaches first is
   not started — its rows stay due for the next run — and the next-due note is still
   written. Fixture only: a fake Connect and a fake Sheets API; no mail is sent. */

import test from "node:test";
import assert from "node:assert/strict";
import { freshServer, workshopAnswers, post } from "./helpers.mjs";
import { handle } from "../netlify/lib/router.mjs";
import { useConnect } from "../netlify/lib/connect.mjs";
import { serverContent, useContent } from "../netlify/lib/content.mjs";
import { useBackup } from "../netlify/lib/backup.mjs";
import { deliveriesSettled, runOutbox } from "../netlify/lib/deliver.mjs";
import { noteSet, noteGet } from "../netlify/lib/published.mjs";
import { many } from "../netlify/lib/db.mjs";

const ip = () => ({ ip: "198.51.100.8" });
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

/* A fake Sheets API with the five calls the writer makes, kept in memory. */
function fakeSheets() {
  const book = { sheets: [] };
  const byTitle = (range) => { const m = range.match(/^'((?:[^']|'')*)'!/); return book.sheets.find((s) => s.properties.title === m[1].replace(/''/g, "'")); };
  return {
    book,
    get: async () => structuredClone({ sheets: book.sheets.map((s) => ({ properties: s.properties, developerMetadata: s.developerMetadata })) }),
    batchUpdate: async (_id, reqs) => {
      for (const r of reqs) {
        if (r.addSheet) book.sheets.push({ properties: { ...r.addSheet.properties }, developerMetadata: [], values: [], format: [] });
        if (r.createDeveloperMetadata) { const d = r.createDeveloperMetadata.developerMetadata; book.sheets.find((s) => s.properties.sheetId === d.location.sheetId).developerMetadata.push({ metadataKey: d.metadataKey, metadataValue: d.metadataValue }); }
        if (r.deleteDeveloperMetadata) { const l = r.deleteDeveloperMetadata.dataFilter.developerMetadataLookup; const s = book.sheets.find((x) => x.properties.sheetId === l.metadataLocation.sheetId); s.developerMetadata = s.developerMetadata.filter((m) => m.metadataKey !== l.metadataKey); }
        if (r.repeatCell || r.addBanding) book.sheets.find((s) => s.properties.sheetId === (r.repeatCell?.range || r.addBanding.bandedRange.range).sheetId).format.push(r);
      }
      return { replies: [] };
    },
    valuesGet: async (_id, range) => ({ values: structuredClone(byTitle(range).values) }),
    valuesUpdate: async (_id, range, values) => { const s = byTitle(range); values.forEach((row, i) => { s.values[i] = row; }); return {}; },
    valuesAppend: async (_id, range, values) => { byTitle(range).values.push(...values); return {}; },
  };
}

test.afterEach(() => { useConnect(null); useBackup(null); delete process.env.RECEIPT_SENDER; });

test("Q-3244: a shortened overall deadline leaves the later kinds due, not started", async () => {
  await freshServer();
  const shipped = serverContent().forms["workshop-request"];
  useContent({ ...serverContent(), forms: { ...serverContent().forms, "workshop-request": { ...shipped, workflow: { ...shipped.workflow, receipt: "on" } } } });
  useConnect(null);
  useBackup(null);
  assert.equal((await handle(post("/api/forms/workshop-request/submit", workshopAnswers()), ip())).status, 200);
  await deliveriesSettled();

  const calls = [];
  useConnect({
    url: "https://connect.example.test", keyId: "outbox-test-key", secret: "o".repeat(40), ssoSecret: "s".repeat(40),
    fetch: async (_url, init) => {
      const body = JSON.parse(init.body);
      calls.push(body.action);
      /* The ingest answer takes longer than the pass's remaining time: the first kind
         finishes its row, and the deadline passes while it runs. */
      if (body.action === "publicFormIngest") { await sleep(1200); return { json: async () => ({ ok: true, ref: body.ref, stored: "new" }) }; }
      return { json: async () => ({ ok: true, messageId: "m-x" }) };
    },
  });
  const sheets = fakeSheets();
  useBackup({ spreadsheetId: "made-up-sheet", sheets });
  process.env.RECEIPT_SENDER = "directors@badgersupports.org";

  await noteSet("outbox-next", null);
  const out = await runOutbox({ deadline: Date.now() + 500 });
  assert.equal(out.woke, true);
  assert.equal(out.ingest.sent, 1, "the first kind ran inside the deadline");
  assert.equal(out.receipts.deferred, true, "the receipt kind was not started after the deadline");
  assert.equal(out.notifies.deferred, true, "the notice kind was not started after the deadline");
  assert.equal(out.backup.deferred, true, "the backup kind was not started after the deadline");
  assert.deepEqual(calls, ["publicFormIngest"], "Connect was asked for the ingest only: no receipt or notice was sent");
  assert.equal(sheets.book.sheets.length, 0, "the workbook was never opened");
  assert.deepEqual((await many("SELECT state FROM outbox WHERE kind = 'mail.receipt'")).map((r) => r.state), ["held"], "the receipt row is left as it was, due for a later run");
  assert.deepEqual((await many("SELECT state FROM outbox WHERE kind = 'sheets.backup'")).map((r) => r.state), ["pending"], "the backup row stays pending for the next run");
  const note = await noteGet("outbox-next");
  assert.ok(note && note.writtenAt, "the next-due note was still written on the way out");
});
