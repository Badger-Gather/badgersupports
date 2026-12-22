/* Q-1481 — the directors' backup workbook (netlify/lib/backup.mjs): confidentiality and Dashboard state.
   Fixture only: every answer below is made up, and the Sheets client is a fake kept in memory.
   Covers PR #14 T14-MS1/DS-10 (retained columns bypass confidentiality), DS-09 (version merging drops
   confidentiality flags), T14-17 (dedupe reads every answer cell) and T14-18 (Dashboard shows the manual
   state, not the effective state). */

import test from "node:test";
import assert from "node:assert/strict";
import { freshServer } from "./helpers.mjs";
import { serverContent } from "../netlify/lib/content.mjs";
import { q } from "../netlify/lib/db.mjs";
import { columnsFor, workbookPlan, writeBackup } from "../netlify/lib/backup.mjs";

/* A fake Sheets API with the five calls the writer makes, kept in memory (the outbox suite's shape),
   recording every valuesGet range so a test can see how much of a tab a run downloads. */
function fakeSheets() {
  const book = { sheets: [] };
  const byTitle = (range) => { const m = range.match(/^'((?:[^']|'')*)'!/); return book.sheets.find((s) => s.properties.title === m[1].replace(/''/g, "'")); };
  const requests = [], gets = [];
  return {
    book, requests, gets,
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
    valuesGet: async (_id, range) => { gets.push(range); return { values: structuredClone(byTitle(range).values) }; },
    valuesUpdate: async (_id, range, values) => { const s = byTitle(range); values.forEach((row, i) => { s.values[i] = row; }); return {}; },
    valuesAppend: async (_id, range, values) => { byTitle(range).values.push(...values); return {}; },
  };
}

test.afterEach(() => { delete process.env.BACKUP_CONFIDENTIAL; });

test("DS-09: a question confidential in any version is left out, whichever definition is seen first", async () => {
  await freshServer();
  const key = "staff-application";
  const shipped = serverContent().forms[key];
  // The shipped definition has `comments` public; an archived version of the same form marks it
  // confidential. Answers were filed under both, so the merged column must be treated as confidential.
  const archived = structuredClone(shipped);
  const mark = (def) => { for (const s of def.sections || []) for (const qq of s.questions || []) if (qq.id === "comments") qq.confidential = true; };
  mark(archived);
  await q("INSERT INTO form_versions(form_key, version, definition, published_by) VALUES($1, 99, $2::jsonb, 'test')", [key, JSON.stringify(archived)]);
  const ids = (await columnsFor(key)).map((c) => c.id);
  assert.ok(!ids.includes("comments"), "a question confidential in an archived version stays out of the workbook");
  assert.ok(!ids.includes("commitments"), "the shipped-confidential question stays out too");
  process.env.BACKUP_CONFIDENTIAL = "include";
  const withConf = (await columnsFor(key)).map((c) => c.id);
  assert.ok(withConf.includes("comments") && withConf.includes("commitments"), "the one setting still includes them on purpose");
});

test("T14-MS1/DS-10 + T14-17: retained tab columns cannot pull in excluded answers, and dedupe reads column A only", async () => {
  await freshServer();
  const sheets = fakeSheets();
  const key = "staff-application";
  const title = serverContent().forms[key].title.slice(0, 90);
  // A tab as it stands after an earlier run: its kept columns name a confidential question
  // (commitments) and an id no permitted definition has (ghost_q), beside a public one (comments).
  sheets.book.sheets.push({
    properties: { sheetId: 42, title },
    developerMetadata: [
      { metadataKey: "bss.backup", metadataValue: `form:${key}` },
      { metadataKey: "bss.backup.columns", metadataValue: JSON.stringify(["commitments", "comments", "ghost_q"]) },
    ],
    values: [["Reference", "Received", "Version", "x", "y", "z"], ["REF-OLD", "2026-01-01 00:00 UTC", 1, "", "", ""]],
    format: [],
  });
  const rows = [
    { form_key: key, ref: "REF-OLD", received_at: new Date(), form_version: 1, answers: { comments: "already there" } },
    { form_key: key, ref: "REF-NEW", received_at: new Date(), form_version: 1, answers: { commitments: "made-up confidential answer", comments: "made-up public answer", ghost_q: "made-up ghost answer" } },
  ];
  const present = await writeBackup({ spreadsheetId: "made-up-sheet", sheets }, rows);
  assert.ok(present.has("REF-OLD") && present.has("REF-NEW"), "both references are reported in the workbook");
  const tab = sheets.book.sheets.find((s) => s.properties.sheetId === 42);
  assert.equal(tab.values.length, 3, "a header, the row already there, and the one new row");
  assert.equal(tab.values.filter((r) => r[0] === "REF-OLD").length, 1, "the reference already there is not written a second time");
  const flat = JSON.stringify(tab.values);
  assert.ok(flat.includes("made-up public answer"), "the permitted answer is written");
  assert.ok(!flat.includes("made-up confidential answer"), "the retained confidential column receives no new answer");
  assert.ok(!flat.includes("made-up ghost answer"), "a retained id with no permitted column receives no answer");
  assert.ok(!tab.values[0].includes("commitments") && !tab.values[0].includes("ghost_q"), "the header names only permitted columns");
  const tabGets = sheets.gets.filter((r) => r.startsWith(`'${title}'`));
  assert.ok(tabGets.length > 0 && tabGets.every((r) => /!A:A$/.test(r)), `dedupe reads only the reference column, got: ${tabGets.join(", ")}`);
});

test("T14-18: the Dashboard shows the effective state — schedule and Google Form link included", async () => {
  await freshServer();
  // Manually open, but its saved schedule closed it: Send would refuse, so the Dashboard must say Closed.
  await q("INSERT INTO form_state(form_key, state, changed_by) VALUES('workshop-request', 'open', 'test') ON CONFLICT (form_key) DO UPDATE SET state = 'open'");
  await q("INSERT INTO form_settings(form_key, version, settings, changed_by) VALUES('workshop-request', 1, $1::jsonb, 'test') ON CONFLICT (form_key) DO UPDATE SET settings = $1::jsonb",
    [JSON.stringify({ opensAt: "", closesAt: "2026-01-01T09:00", deadline: "", googleFormUrl: "" })]);
  // Manually open with a Google Form link set: intake is elsewhere, so the Dashboard must say Closed.
  await q("INSERT INTO form_state(form_key, state, changed_by) VALUES('program-request', 'open', 'test') ON CONFLICT (form_key) DO UPDATE SET state = 'open'");
  await q("INSERT INTO form_settings(form_key, version, settings, changed_by) VALUES('program-request', 1, $1::jsonb, 'test') ON CONFLICT (form_key) DO UPDATE SET settings = $1::jsonb",
    [JSON.stringify({ opensAt: "", closesAt: "", deadline: "", googleFormUrl: "https://forms.example.test/made-up" })]);
  const plan = await workbookPlan({ now: new Date("2026-06-01T12:00:00Z") });
  const line = (title) => plan.dashboard.find((r) => r[0] === title);
  assert.equal(line(serverContent().forms["workshop-request"].title)[1], "Closed", "a form past its scheduled close reads Closed");
  assert.equal(line(serverContent().forms["program-request"].title)[1], "Closed", "a form sent to a Google Form reads Closed");
  assert.equal(line(serverContent().forms["email-list"].title)[1], "Open", "an untouched open form still reads Open");
});

test("P19-1: an excluded question keeps its physical column, so later answers stay under their own headers", async () => {
  await freshServer();
  const sheets = fakeSheets();
  const key = "staff-application";
  const title = serverContent().forms[key].title.slice(0, 90);
  sheets.book.sheets.push({
    properties: { sheetId: 43, title },
    developerMetadata: [
      { metadataKey: "bss.backup", metadataValue: `form:${key}` },
      { metadataKey: "bss.backup.columns", metadataValue: JSON.stringify(["commitments", "comments", "ghost_q"]) },
    ],
    values: [["Reference", "Received", "Version", "x", "y", "z"], ["REF-OLD", "2026-01-01 00:00 UTC", 1, "", "old public answer", ""]],
    format: [],
  });
  const rows = [
    { form_key: key, ref: "REF-NEW", received_at: new Date(), form_version: 1, answers: { comments: "new public answer" } },
  ];
  await writeBackup({ spreadsheetId: "made-up-sheet", sheets }, rows);
  const tab = sheets.book.sheets.find((s) => s.properties.sheetId === 43);
  const added = tab.values.find((r) => r[0] === "REF-NEW");
  assert.equal(added[4], "new public answer", "the comments answer lands in comments' physical column (index 4), not shifted left by the excluded columns beside it");
  assert.equal(tab.values[0][3], "", "the excluded column's header cell is blank, holding its place");
  assert.equal(tab.values[0][5], "", "the unknown column's header cell is blank, holding its place");
  const meta = tab.developerMetadata.find((m) => m.metadataKey === "bss.backup.columns");
  assert.deepEqual(JSON.parse(meta.metadataValue).slice(0, 3), ["commitments", "comments", "ghost_q"], "the stored layout keeps the excluded ids in place");
});

test("P19-13: the Dashboard's failed count includes parked (stuck) rows", async () => {
  await freshServer();
  const key = "workshop-request";
  const sub = (await q("INSERT INTO submissions (ref, form_key, form_version, idem_key, answers, anonymous) VALUES ('REF-PARKED', $1, 1, 'p19-13-fixture', '{}'::jsonb, false) RETURNING id", [key])).rows[0];
  await q("INSERT INTO outbox (kind, submission_id, dedupe_key, state) VALUES ('connect.ingest', $1, 'p19-13-parked', 'stuck')", [sub.id]);
  const plan = await workbookPlan({ now: new Date("2026-06-01T12:00:00Z") });
  const line = plan.dashboard.find((r) => r[0] === serverContent().forms[key].title);
  assert.equal(line[7], 1, "a parked row counts as failed to reach Connect on the Dashboard");
});
