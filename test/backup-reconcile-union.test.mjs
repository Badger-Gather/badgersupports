/* Q-3235: backups() reconcile in netlify/lib/deliver.mjs. The first writeBackup attempt can
   confirm references (they ride on its error as backupPresent) before failing late; the
   reconcile retry can fail earlier, before confirming any. The rows either attempt
   confirmed are marked sent — the retry's smaller set never discards the first attempt's
   references, because a rights deletion collects only 'sent' rows. Fixture only: a fake
   Sheets API in memory; nothing reaches Google. */

import test from "node:test";
import assert from "node:assert/strict";
import { freshServer, workshopAnswers, post } from "./helpers.mjs";
import { handle } from "../netlify/lib/router.mjs";
import { useConnect } from "../netlify/lib/connect.mjs";
import { useBackup } from "../netlify/lib/backup.mjs";
import { deliveriesSettled, runOutbox } from "../netlify/lib/deliver.mjs";
import { noteSet } from "../netlify/lib/published.mjs";
import { many } from "../netlify/lib/db.mjs";

const ip = () => ({ ip: "198.51.100.7" });

/* A fake Sheets API with the five calls the writer makes, kept in memory. */
function fakeSheets() {
  const book = { sheets: [] };
  const byTitle = (range) => { const m = range.match(/^'((?:[^']|'')*)'!/); return book.sheets.find((s) => s.properties.title === m[1].replace(/''/g, "'")); };
  const requests = [];
  return {
    book, requests,
    get: async () => structuredClone({ sheets: book.sheets.map((s) => ({ properties: s.properties, developerMetadata: s.developerMetadata })) }),
    batchUpdate: async (_id, reqs) => {
      requests.push(...reqs);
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

test("Q-3235: a retry that fails earlier does not discard the references the first attempt confirmed", async () => {
  await freshServer();
  useConnect(null);
  useBackup(null);
  assert.equal((await handle(post("/api/forms/workshop-request/submit", workshopAnswers()), ip())).status, 200);
  await deliveriesSettled();

  const sheets = fakeSheets();
  const realGet = sheets.get;
  const realUpdate = sheets.valuesUpdate;
  let gets = 0, updates = 0;
  /* First attempt: the form tab's header write (update 1) and the append land, then the
     Start tab rewrite (update 2) fails — the error carries the appended reference.
     Retry: the workbook read itself fails, earlier than the first attempt got, so the
     retry confirms nothing. */
  sheets.get = async (...a) => { gets++; if (gets === 3) throw Object.assign(new Error("the workbook read failed"), { code: "backup.test" }); return realGet(...a); };
  sheets.valuesUpdate = async (...a) => { updates++; if (updates === 2) throw Object.assign(new Error("the Start tab write failed"), { code: "backup.test" }); return realUpdate(...a); };
  useBackup({ spreadsheetId: "made-up-sheet", sheets });

  await noteSet("outbox-next", null);
  const r = await runOutbox();
  assert.equal(r.backup.sent, 1, "the row the first attempt confirmed is reported sent, not failed");
  const rows = await many("SELECT state FROM outbox WHERE kind = 'sheets.backup'");
  assert.deepEqual(rows.map((x) => x.state), ["sent"], "and its outbox row says sent, so a rights deletion can see the copy");
  const tab = sheets.book.sheets.find((s) => s.developerMetadata.some((m) => m.metadataValue === "form:workshop-request"));
  assert.equal(tab.values.length, 2, "the answer is in the workbook exactly once (header and one row)");
});
