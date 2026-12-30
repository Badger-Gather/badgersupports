/* Q-3247: the staff retry (deliver.mjs run(), the forced 'Send waiting answers now' path)
   returned at the Connect-configuration check, before the forced backups() call, so a
   stuck or failed backup row had no staff recovery path in exactly the state the
   scheduled worker serves — backups configured, Connect absent. A forced run with no
   Connect configuration now still runs backups, and only the kinds that need no Connect
   configuration. Fixture only: a fake Sheets API in memory; nothing reaches Google. */

import test from "node:test";
import assert from "node:assert/strict";
import { freshServer, workshopAnswers, post } from "./helpers.mjs";
import { handle } from "../netlify/lib/router.mjs";
import { useConnect } from "../netlify/lib/connect.mjs";
import { useBackup } from "../netlify/lib/backup.mjs";
import { deliveriesSettled, deliverOnce } from "../netlify/lib/deliver.mjs";
import { many, q } from "../netlify/lib/db.mjs";

const ip = () => ({ ip: "198.51.100.10" });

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

test.afterEach(() => { useConnect(null); useBackup(null); });

test("Q-3247: a forced run with Connect absent still attempts the backup rows", async () => {
  await freshServer();
  useConnect(null);
  useBackup(null);
  assert.equal((await handle(post("/api/forms/workshop-request/submit", workshopAnswers()), ip())).status, 200);
  await deliveriesSettled();

  const sheets = fakeSheets();
  useBackup({ spreadsheetId: "made-up-sheet", sheets });

  /* Park the backup row the way five failures would leave it: only a forced run claims it. */
  await q("UPDATE outbox SET state = 'stuck', attempts = 5, claim_until = NULL, claim_token = NULL WHERE kind = 'sheets.backup'");

  const plain = await deliverOnce();
  assert.equal(plain.configured, false, "an ordinary run still reports Connect unconfigured");
  assert.deepEqual((await many("SELECT state FROM outbox WHERE kind = 'sheets.backup'")).map((r) => r.state), ["stuck"], "and does not touch the parked backup row");

  const r = await deliverOnce({ force: true });
  assert.equal(r.configured, false, "the forced run still reports configured: false for the Connect kinds");
  assert.equal(r.backup.sent, 1, "the forced run attempted the backup row and sent it");
  assert.deepEqual((await many("SELECT state FROM outbox WHERE kind = 'sheets.backup'")).map((x) => x.state), ["sent"]);
  const tab = sheets.book.sheets.find((s) => s.developerMetadata.some((m) => m.metadataValue === "form:workshop-request"));
  assert.equal(tab.values.length, 2, "the answer reached the workbook (header and one row)");
  assert.deepEqual((await many("SELECT state FROM outbox WHERE kind = 'connect.ingest'")).map((x) => x.state), ["pending"], "the Connect kinds were not attempted");
});
