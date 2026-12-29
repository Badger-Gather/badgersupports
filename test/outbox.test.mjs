/* The outbox (netlify/lib/deliver.mjs) and the directors' backup workbook (netlify/lib/backup.mjs), against a fake
   Connect and a fake Sheets API. Fixture only: nothing here reaches Connect, Google or any mail service, and no
   schedule is registered. Avery Example and every answer are made up. */

import test from "node:test";
import assert from "node:assert/strict";
import { freshServer, workshopAnswers, post } from "./helpers.mjs";
import { handle } from "../netlify/lib/router.mjs";
import { useConnect } from "../netlify/lib/connect.mjs";
import { serverContent, useContent } from "../netlify/lib/content.mjs";
import { useAdapter, many, q, one } from "../netlify/lib/db.mjs";
import { deliverOnce, deliverDue, deliveriesSettled, runOutbox, deliveryCounts, MAX_WAIT_MINUTES, MAX_ATTEMPTS, spoilOutboxNote, OUTBOX_NOTE_MAX_AGE_MS } from "../netlify/lib/deliver.mjs";
import { useBackup, workbookPlan, COLOURS } from "../netlify/lib/backup.mjs";
import { noteSet, noteGet } from "../netlify/lib/published.mjs";

const ip = (n = 1) => ({ ip: `198.51.100.${n}` });
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

/* A fake Connect: Website Forms keeps one copy per ref, the mail path one message per dedupe key. `fail(action,
   n)` says what the nth call of an action does: "down" (never arrives), "lost" (arrives, the answer is lost). */
function fakeConnect({ fail = () => null, slow = 0 } = {}) {
  const stored = new Map(), mailed = new Map(), notified = new Map(), calls = [];
  const n = {};
  return {
    stored, mailed, notified, calls,
    cfg: {
      url: "https://connect.example.test", keyId: "outbox-test-key", secret: "o".repeat(40), ssoSecret: "s".repeat(40),
      fetch: async (url, init) => {
        const body = JSON.parse(init.body);
        n[body.action] = (n[body.action] || 0) + 1;
        calls.push(body.action);
        if (slow) await sleep(slow);
        const how = fail(body.action, n[body.action]);
        if (how === "down") throw new TypeError("offline");
        let reply;
        if (body.action === "publicFormIngest") { const again = stored.has(body.ref); stored.set(body.ref, body); reply = { ok: true, ref: body.ref, stored: again ? "already" : "new" }; }
        else if (body.action === "publicReceipt") { const again = mailed.has(body.dedupeKey); if (!again) mailed.set(body.dedupeKey, body); reply = { ok: true, messageId: `m-${mailed.size}`, sent: again ? "already" : "new" }; }
        else if (body.action === "publicNotify") { const again = notified.has(body.dedupeKey); if (!again) notified.set(body.dedupeKey, body); reply = { ok: true, messageId: `n-${notified.size}`, sent: again ? "already" : "new" }; }
        else reply = { ok: false };
        if (how === "lost") throw new TypeError("connection reset");
        return { json: async () => reply };
      },
    },
  };
}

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

/* Submissions stored with nothing set up, so they wait; then the given Connect and workbook. */
async function waiting(count, { connect, sheets = null, forms = null } = {}) {
  const db = await freshServer();
  if (forms) useContent({ ...serverContent(), forms: { ...serverContent().forms, ...forms } });
  useConnect(null);
  useBackup(null);
  for (let i = 0; i < count; i++) assert.equal((await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ group_notes: `Made-up request ${i + 1}.` })), ip(i + 1))).status, 200);
  await deliveriesSettled();
  if (connect) useConnect(connect.cfg);
  if (sheets) useBackup({ spreadsheetId: "made-up-sheet", sheets });
  return db;
}
/* Rows put back by hand do not move the note a scheduled run reads; this clears it, as a new submission would. */
const wake = () => noteSet("outbox-next", null);
const rows = (kind) => many("SELECT o.state, o.attempts, o.last_error, s.ref FROM outbox o JOIN submissions s ON s.id = o.submission_id WHERE o.kind = $1 ORDER BY o.id", [kind]);

test.afterEach(() => { useConnect(null); useBackup(null); delete process.env.RECEIPT_SENDER; delete process.env.BACKUP_CONFIDENTIAL; });

test("two workers at once send each row once: a claimed row is skipped, and a stopped worker's claim runs out", async () => {
  const connect = fakeConnect({ slow: 40 });
  await waiting(4, { connect });
  const [a, b] = await Promise.all([deliverOnce(), deliverOnce()]);
  assert.equal(a.sent + b.sent, 4);
  assert.equal(connect.calls.filter((c) => c === "publicFormIngest").length, 4, "no submission was sent twice");
  assert.deepEqual((await rows("connect.ingest")).map((r) => r.state), ["sent", "sent", "sent", "sent"]);

  // A worker that stopped mid-send leaves its claim; nobody takes the row until the claim runs out.
  await waiting(1, { connect: fakeConnect() });
  await q("UPDATE outbox SET claim_until = now() + interval '1 minute', claim_token = 'gone-worker' WHERE kind = 'connect.ingest'");
  assert.equal((await deliverOnce()).sent, 0);
  await q("UPDATE outbox SET claim_until = now() - interval '1 second' WHERE kind = 'connect.ingest'");
  assert.equal((await deliverOnce()).sent, 1);
});

test("a failed row waits two, four, eight, then fifteen minutes at most, so a run every fifteen retries within thirty", async () => {
  await waiting(1, { connect: fakeConnect({ fail: () => "down" }) });
  const waits = [];
  for (let i = 0; i < 4; i++) {
    await deliverOnce({ force: true });
    const r = await one("SELECT extract(epoch FROM next_at - now()) / 60 AS m, attempts, state, last_error FROM outbox WHERE kind = 'connect.ingest'");
    waits.push(Math.round(Number(r.m)));
    assert.equal(r.state, "failed");
    assert.equal(r.last_error, "connect.unreachable");
  }
  // The fifth failure is not a wait at all: the row parks (the ceiling test below).
  assert.deepEqual(waits, [2, 4, 8, 15]);
  assert.equal(MAX_WAIT_MINUTES, 15);
  assert.ok(MAX_WAIT_MINUTES + 15 <= 30, "the longest wait plus one schedule period is within thirty minutes");
});

/* The ceiling (audit F-REL-1): a delivery that can never succeed was retried forever. At MAX_ATTEMPTS
   failures the row parks in 'stuck'; nothing claims it on its own again, the counts a director reads
   say parked rather than still failing, and a person's Try again — a forced run — is what sends it. */
test("a row that can never be sent stops at the attempts ceiling, waits for a person, and goes when one sends it", async () => {
  const down = fakeConnect({ fail: () => "down" });
  await waiting(1, { connect: down });
  for (let i = 0; i < MAX_ATTEMPTS - 1; i++) await deliverOnce({ force: true });
  let row = (await rows("connect.ingest"))[0];
  assert.equal(row.state, "failed");
  assert.equal(row.attempts, MAX_ATTEMPTS - 1);
  await deliverOnce({ force: true });
  row = (await rows("connect.ingest"))[0];
  assert.equal(row.state, "stuck", "the failure that reaches the ceiling parks the row");
  assert.equal(row.attempts, MAX_ATTEMPTS);
  assert.equal(row.last_error, "connect.unreachable", "and the reason it stopped is kept on the row");
  const calls = down.calls.length;
  assert.equal((await deliverOnce()).failed, 0, "a due run does not take it");
  await wake();
  await runOutbox({ now: Date.now() + 60 * 60_000 });
  assert.equal(down.calls.length, calls, "a woken scheduled run does not ask Connect again");
  assert.equal((await rows("connect.ingest"))[0].state, "stuck");
  const counts = await deliveryCounts();
  assert.equal(counts["workshop-request"].stuck, 1, "the counts say parked");
  assert.equal(counts["workshop-request"].failed, 0, "not still failing");
  useConnect(fakeConnect().cfg);
  assert.equal((await deliverDue({ force: true })).sent, 1, "Try again claims a stuck row, as a person asked");
  assert.equal((await rows("connect.ingest"))[0].state, "sent");
});

test("an answer lost on the way back is sent again with the same reference and kept once", async () => {
  const connect = fakeConnect({ fail: (action, n) => (action === "publicFormIngest" && n === 1 ? "lost" : null) });
  await waiting(1, { connect });
  assert.equal((await deliverOnce()).failed, 1);
  await q("UPDATE outbox SET next_at = now() WHERE kind = 'connect.ingest'");
  assert.equal((await deliverOnce()).sent, 1);
  assert.equal(connect.calls.length, 2, "sent twice");
  assert.equal(connect.stored.size, 1, "stored once");
});

test("the scheduled run: with nothing due it returns without touching the database", async () => {
  const db = await waiting(2, { connect: fakeConnect() });
  let queries = 0;
  useAdapter({ ...db, query: (...a) => { queries++; return db.query(...a); }, transaction: (fn) => { queries++; return db.transaction(fn); } });
  const first = await runOutbox();
  assert.equal(first.woke, true);
  assert.equal(first.ingest.sent, 2);
  const used = queries;
  assert.ok(used > 0);
  const second = await runOutbox();
  assert.deepEqual(second, { woke: false });
  assert.equal(queries, used, "no query when nothing is due");
  // A failure notes when it is due; the run wakes for it then, not before.
  await waiting(1, { connect: fakeConnect({ fail: () => "down" }) });
  await deliverOnce();
  assert.deepEqual(await runOutbox(), { woke: false });
  assert.equal((await runOutbox({ now: Date.now() + 3 * 60_000 })).woke, true);
});

test("receipts: held until a sender is verified, then sent once each; never for an anonymous form", async () => {
  const connect = fakeConnect();
  await freshServer();
  const shipped = serverContent().forms["workshop-request"];
  // Receipts are switched on per form; none is on as shipped, so this case switches one on.
  await waiting(2, { connect, forms: { "workshop-request": { ...shipped, workflow: { ...shipped.workflow, receipt: "on" } } } });
  assert.deepEqual((await many("SELECT state, hold_reason FROM outbox WHERE kind = 'mail.receipt'")).map((r) => `${r.state}:${r.hold_reason}`), ["held:sender-unverified", "held:sender-unverified"]);
  const off = await runOutbox();
  assert.equal(off.receipts.configured, false);
  assert.equal(connect.mailed.size, 0, "no sender, no mail");

  process.env.RECEIPT_SENDER = "someone@example.com";
  assert.deepEqual(await runOutbox(), { woke: false }, "only a badgersupports.org address is a sender: nothing more is set up, so nothing wakes");
  process.env.RECEIPT_SENDER = "directors@badgersupports.org";
  const on = await runOutbox();
  assert.equal(on.receipts.sent, 2);
  const mail = [...connect.mailed.values()];
  assert.deepEqual(mail.map((m) => [m.to, m.template, m.sender]), [["avery@example.org", "public.workshop-request.receipt", "directors@badgersupports.org"], ["avery@example.org", "public.workshop-request.receipt", "directors@badgersupports.org"]]);
  await q("UPDATE outbox SET state = 'pending', next_at = now() WHERE kind = 'mail.receipt'");
  await wake();
  assert.equal((await runOutbox()).receipts.sent, 2);
  assert.equal(connect.mailed.size, 2, "sent again, mailed once: Connect keeps one message per dedupe key");

  // A receipt row for an anonymous form (none can be written; this one is put there by hand) is cancelled.
  await q("UPDATE submissions SET anonymous = true");
  await q("INSERT INTO outbox (kind, submission_id, dedupe_key) SELECT 'mail.receipt', id, 'mail.receipt:hand-' || id FROM submissions LIMIT 1");
  await wake();
  await runOutbox();
  assert.equal(connect.mailed.size, 2);
  assert.equal((await one("SELECT state FROM outbox WHERE dedupe_key LIKE 'mail.receipt:hand-%'")).state, "cancelled");
});

test("notices: a workshop request queues one notice to Programs, held until a sender is verified, then sent once each and addressed by Connect", async () => {
  const connect = fakeConnect();
  // The shipped workshop request has workflow.notify on (Programs asked for one per request,
  // 11 Nov 2026); no other form submitted here does.
  await waiting(2, { connect });
  assert.deepEqual((await many("SELECT state, hold_reason FROM outbox WHERE kind = 'mail.notify'")).map((r) => `${r.state}:${r.hold_reason}`), ["held:sender-unverified", "held:sender-unverified"]);
  const off = await runOutbox();
  assert.equal(off.notifies.configured, false);
  assert.equal(connect.notified.size, 0, "no sender, no notice");

  process.env.RECEIPT_SENDER = "directors@badgersupports.org";
  const on = await runOutbox();
  assert.equal(on.notifies.sent, 2);
  const notes = [...connect.notified.values()];
  assert.deepEqual(notes.map((m) => [m.action, m.template, m.sender, "to" in m]), [["publicNotify", "public.workshop-request.notify", "directors@badgersupports.org", false], ["publicNotify", "public.workshop-request.notify", "directors@badgersupports.org", false]],
    "each notice names its template and the verified sender, and no recipient: Connect addresses it to Programs");
  assert.deepEqual(notes.map((m) => m.ref), (await rows("mail.notify")).map((r) => r.ref), "one notice per submission, by its reference");
  await q("UPDATE outbox SET state = 'pending', next_at = now() WHERE kind = 'mail.notify'");
  await wake();
  assert.equal((await runOutbox()).notifies.sent, 2);
  assert.equal(connect.notified.size, 2, "sent again, mailed once: Connect keeps one notice per dedupe key");
});

test("the backup workbook: Start Here, a Dashboard of counts, and a styled tab per form; each answer once, never a formula", async () => {
  const sheets = fakeSheets();
  await waiting(2, { connect: fakeConnect(), sheets });
  await q("UPDATE submissions SET answers = jsonb_set(answers, '{group_notes}', '\"=HYPERLINK(\\\"https://example.org\\\")\"') WHERE id = (SELECT min(id) FROM submissions)");
  const r = await runOutbox();
  assert.equal(r.backup.sent, 2);
  const tag = (s) => s.developerMetadata.find((m) => m.metadataKey === "bss.backup")?.metadataValue;
  assert.deepEqual(sheets.book.sheets.map(tag), ["start", "dashboard", "form:workshop-request"]);
  const [start, dash, tab] = sheets.book.sheets;
  assert.equal(start.values[0][0], "Start Here");
  assert.ok(start.values.flat().some((v) => /confidential are not in this file/.test(v)));
  assert.deepEqual(dash.values[0], ["Form", "Open or Closed", "Answers", "Last 7 Days", "Last 30 Days", "Latest", "Waiting for Connect", "Not Reaching Connect"]);
  const line = dash.values.find((v) => v[0] === serverContent().forms["workshop-request"].title);
  assert.deepEqual(line.slice(2, 5), [2, 2, 2]);
  assert.ok(!JSON.stringify(dash.values).includes("Avery"), "the Dashboard holds counts, never an answer");
  assert.deepEqual(tab.values[0].slice(0, 3), ["Reference", "Received", "Version"]);
  assert.equal(tab.values.length, 3);
  assert.ok(tab.values.flat().includes(`'=HYPERLINK("https://example.org")`), "an answer that starts like a formula is written as words");
  // Styled in the brand's colours, a frozen header, no edge drawn in colour.
  assert.equal(tab.properties.gridProperties.frozenRowCount, 1);
  assert.deepEqual(tab.format.find((f) => f.repeatCell).repeatCell.cell.userEnteredFormat.backgroundColor, COLOURS.cream);
  assert.ok(!JSON.stringify(sheets.requests).includes("borders"), "no borders at all, so no coloured edge");

  // A retry, a renamed tab and a new answer: still one row each, found by its tag.
  tab.properties.title = "Renamed by a director";
  await q("UPDATE outbox SET state = 'pending', next_at = now() WHERE kind = 'sheets.backup'");
  await wake();
  assert.equal((await runOutbox()).backup.sent, 2, "the retry ran, and found both rows there");
  assert.equal(tab.values.length, 3, "no second copy");
  assert.equal(sheets.book.sheets.length, 3, "no second tab");
});

test("confidential answers stay out of the workbook unless the one setting says otherwise", async () => {
  await freshServer();
  const { columnsFor } = await import("../netlify/lib/backup.mjs");
  const all = (await columnsFor("staff-application")).map((c) => c.id);
  process.env.BACKUP_CONFIDENTIAL = "include";
  const withConf = (await columnsFor("staff-application")).map((c) => c.id);
  assert.ok(withConf.length > all.length, "the staff application has confidential questions");
  assert.ok(withConf.filter((id) => !all.includes(id)).length > 0);
  const plan = await workbookPlan();
  assert.ok(!plan.start.flat().some((v) => /confidential/.test(v)), "and Start Here stops saying they are left out");
});

test("one submission, everything set up: one Connect record, one receipt, one sheet row; a retry makes no second", async () => {
  const connect = fakeConnect();
  const sheets = fakeSheets();
  const shipped = (await freshServer(), serverContent().forms["workshop-request"]);
  await waiting(1, { connect, sheets, forms: { "workshop-request": { ...shipped, workflow: { ...shipped.workflow, receipt: "on" } } } });
  process.env.RECEIPT_SENDER = "directors@badgersupports.org";
  await runOutbox();
  await q("UPDATE outbox SET state = 'pending', next_at = now()");
  await wake();
  const again = await runOutbox();
  assert.deepEqual([again.ingest.sent, again.receipts.sent, again.backup.sent], [1, 1, 1], "every kind ran again");
  await runOutbox({ now: Date.now() + 60 * 60_000 });
  assert.equal(connect.stored.size, 1);
  assert.equal(connect.mailed.size, 1);
  assert.equal(sheets.book.sheets.find((s) => s.developerMetadata.some((m) => m.metadataValue === "form:workshop-request")).values.length, 2, "a header and one row");
  assert.deepEqual((await rows("connect.ingest")).map((r) => r.state), ["sent"]);
});

/* Q-1474 (T14-M13): a row that parked in 'stuck' after five failures could only be retried for the
   Connect ingest: the staff Try again run called ingest alone, so a stuck receipt, notice or backup
   row had no path back. A forced run now carries every kind, with the same force and form scope. */
test("a forced Try again run retries stuck receipt, notice and backup rows, not only the ingest", async () => {
  const connect = fakeConnect();
  const sheets = fakeSheets();
  const shipped = serverContent().forms["workshop-request"];
  await waiting(1, { connect, sheets, forms: { "workshop-request": { ...shipped, workflow: { ...shipped.workflow, receipt: "on" } } } });
  process.env.RECEIPT_SENDER = "directors@badgersupports.org";
  await q("UPDATE outbox SET state = 'stuck', attempts = 5, claim_until = NULL, claim_token = NULL");
  const r = await deliverDue({ force: true });
  assert.equal(connect.mailed.size, 1, "the stuck receipt was sent");
  assert.equal(connect.notified.size, 1, "the stuck notice was sent");
  const tab = sheets.book.sheets.find((s) => s.developerMetadata.some((m) => m.metadataValue === "form:workshop-request"));
  assert.equal(tab.values.length, 2, "the stuck backup row reached the workbook (header and one row)");
  assert.deepEqual((await many("SELECT DISTINCT state FROM outbox")).map((x) => x.state), ["sent"], "every kind's row is sent");
  assert.ok(r.sent >= 3, "the forced run reports the other kinds it sent, not only the ingest");
});

/* Q-1474 (T14-M12): writeBackup appends a form's rows before it rewrites the Start and Dashboard
   tabs, so a failure in those later writes threw with the answers already in the workbook — and
   backups() marked every row failed and released its claim, leaving a Sheets copy no rights
   deletion could see (deletion collects 'sent' rows). The writer now names the references it did
   write on the error, and backups() reconciles once before failing any row. */
test("a backup failure after the append does not mark a written row failed: it is reconciled and sent", async () => {
  const sheets = fakeSheets();
  const realUpdate = sheets.valuesUpdate;
  let updates = 0;
  sheets.valuesUpdate = async (...a) => {
    updates++;
    if (updates === 2) throw Object.assign(new Error("the Start tab write failed"), { code: "backup.test" });
    return realUpdate(...a);
  };
  await waiting(1, { connect: fakeConnect(), sheets });
  const r = await runOutbox();
  assert.equal(r.backup.sent, 1, "the row that reached the workbook is reported sent, not failed");
  assert.equal((await rows("sheets.backup"))[0].state, "sent", "and its outbox row says sent, so a rights deletion can see the copy");
  const tab = sheets.book.sheets.find((s) => s.developerMetadata.some((m) => m.metadataValue === "form:workshop-request"));
  assert.equal(tab.values.length, 2, "the answer is in the workbook exactly once");
});

/* Q-1474 (T14-M14, conditional write): noteNextDue used to write its next-due note unconditionally
   from a query that could predate a new submission, so a stale "nothing due" note could land after
   the submission's spoil of the note and put the scheduled run back to sleep indefinitely. The note
   is now re-read before it is written; a change during the query restarts the computation. */
test("a submission landing while the next-due note is computed is not overwritten by the stale note", async () => {
  const connect = fakeConnect();
  const db = await waiting(1, { connect });
  await deliverOnce();
  assert.equal((await rows("connect.ingest"))[0].state, "sent");
  let armed = true;
  useAdapter({
    ...db,
    query: async (...a) => {
      const out = await db.query(...a);
      if (armed && String(a[0]).includes("min(greatest")) {
        armed = false;
        // The query's answer is already fixed; only now does the new work land and spoil the note,
        // exactly as intake saves a submission and then spoils it.
        await db.query("UPDATE outbox SET state = 'pending', next_at = now(), sent_at = NULL WHERE kind = 'connect.ingest'");
        await spoilOutboxNote();
      }
      return out;
    },
    transaction: (fn) => db.transaction(fn),
  });
  try { await deliverOnce(); } finally { useAdapter(db); }
  const note = await noteGet("outbox-next");
  assert.ok(note && note.at !== null, "the note names the new work instead of saying nothing is due");
  const out = await runOutbox();
  assert.equal(out.woke, true, "the scheduled run wakes for the new work");
  assert.equal((await rows("connect.ingest"))[0].state, "sent");
});

/* Q-1474 (T14-M14, lifetime): a "nothing due" note used to hold forever, so if one ever landed over
   work (or the world changed under it) every later scheduled run reported no work. An empty note
   now carries when it was written and is trusted for at most twenty-four hours (Q-2961). */
test("the nothing-due note trust window is twenty-four hours", () => {
  assert.equal(OUTBOX_NOTE_MAX_AGE_MS, 24 * 60 * 60_000);
});

test("a nothing-due note older than its lifetime no longer keeps the scheduled run asleep", async () => {
  const connect = fakeConnect();
  await waiting(1, { connect });
  await noteSet("outbox-next", { at: null, kinds: ["connect.ingest"], writtenAt: new Date(Date.now() - 25 * 60 * 60_000).toISOString() });
  const out = await runOutbox();
  assert.equal(out.woke, true, "the stale empty note is not trusted: the run checks the database");
  assert.equal(out.ingest.sent, 1, "and the waiting row is sent");
  assert.deepEqual(await runOutbox(), { woke: false }, "the fresh note the run leaves behind is trusted again");
});

test("a nothing-due note two hours old is still trusted and the run stays asleep", async () => {
  const connect = fakeConnect();
  await waiting(1, { connect });
  await noteSet("outbox-next", { at: null, kinds: ["connect.ingest"], writtenAt: new Date(Date.now() - 2 * 60 * 60_000).toISOString() });
  assert.deepEqual(await runOutbox(), { woke: false }, "inside the trust window the run does not wake the database");
});

test("P19-15: the receipt loop stops starting rows at the delivery budget", async () => {
  const mailed = new Map();
  const realNow = Date.now;
  let t = realNow();
  const connect = {
    cfg: {
      url: "https://connect.example.test", keyId: "outbox-test-key", secret: "o".repeat(40), ssoSecret: "s".repeat(40),
      fetch: async (url, init) => {
        const body = JSON.parse(init.body);
        if (body.action === "publicReceipt") { t += 41_000; mailed.set(body.dedupeKey, body); return { json: async () => ({ ok: true, messageId: "m-x" }) }; }
        if (body.action === "publicFormIngest") return { json: async () => ({ ok: true, ref: body.ref, stored: "new" }) };
        if (body.action === "publicNotify") return { json: async () => ({ ok: true, messageId: "n-x" }) };
        return { json: async () => ({ ok: false }) };
      },
    },
  };
  const shipped = serverContent().forms["workshop-request"];
  await waiting(3, { connect, forms: { "workshop-request": { ...shipped, workflow: { ...shipped.workflow, receipt: "on" } } } });
  process.env.RECEIPT_SENDER = "directors@badgersupports.org";
  Date.now = () => t;
  try { await deliverOnce({ force: true }); } finally { Date.now = realNow; }
  assert.equal(mailed.size, 1, "only the receipt started inside the budget was sent");
  const states = (await rows("mail.receipt")).map((r) => r.state).sort();
  assert.deepEqual(states, ["pending", "pending", "sent"], "the rows the budget cut off stay pending for the next run, not failed or lost");
});

/* Q-3027 (PF-4): the receipt loop's budget-deadline break returned without releasing
   the claims of the rows it never started, unlike the ingest loop's identical break,
   so unstarted receipts stayed claimed for up to CLAIM_SECONDS (120). The loop now
   releases this run's claims on the way out, as ingest does. */
test("Q-3027: the receipt loop releases the claims of rows the budget cut off", async () => {
  const realNow = Date.now;
  let t = realNow();
  const connect = {
    cfg: {
      url: "https://connect.example.test", keyId: "outbox-test-key", secret: "o".repeat(40), ssoSecret: "s".repeat(40),
      fetch: async (url, init) => {
        const body = JSON.parse(init.body);
        if (body.action === "publicReceipt") { t += 41_000; return { json: async () => ({ ok: true, messageId: "m-x" }) }; }
        if (body.action === "publicFormIngest") return { json: async () => ({ ok: true, ref: body.ref, stored: "new" }) };
        if (body.action === "publicNotify") return { json: async () => ({ ok: true, messageId: "n-x" }) };
        return { json: async () => ({ ok: false }) };
      },
    },
  };
  const shipped = serverContent().forms["workshop-request"];
  await waiting(3, { connect, forms: { "workshop-request": { ...shipped, workflow: { ...shipped.workflow, receipt: "on" } } } });
  process.env.RECEIPT_SENDER = "directors@badgersupports.org";
  Date.now = () => t;
  try { await deliverOnce({ force: true }); } finally { Date.now = realNow; }
  const claims = await many("SELECT state, claim_until, claim_token FROM outbox WHERE kind = 'mail.receipt' ORDER BY id");
  const unstarted = claims.filter((r) => r.state === "pending");
  assert.equal(unstarted.length, 2, "the two receipts the budget cut off stay pending");
  assert.ok(unstarted.every((r) => r.claim_until === null && r.claim_token === null), "their claims are released at once, not left to run out over 120 seconds");
});

/* Q-3014 (PF-1): a failed outbox-note read was treated as "no note" and the note was
   overwritten unconditionally, so a spoil (at: 0) landing during the query could be
   erased and the scheduled run stayed asleep behind the stale note. With the read
   failing, noteNextDue must write nothing at all, and the spoil must survive. */
test("Q-3014: a failed outbox-note read writes nothing and the spoil survives", async () => {
  const { useStore, memoryStore } = await import("../netlify/lib/published.mjs");
  const connect = fakeConnect();
  await waiting(1, { connect });
  await spoilOutboxNote();
  const inner = memoryStore();
  await inner.set("notes/outbox-next", { at: 0, kinds: null });
  const writes = [];
  useStore({
    ...inner,
    getEntry: async () => { throw new Error("note store read failed"); },
    set: async (k, v) => { writes.push(k); await inner.set(k, v); },
    setEntry: async (k, v, c) => { writes.push(k); return inner.setEntry(k, v, c); },
  });
  try {
    await deliverOnce();
    assert.equal((await rows("connect.ingest"))[0].state, "sent", "the delivery itself still runs");
    assert.deepEqual(writes.filter((k) => k === "notes/outbox-next"), [], "no note write was attempted from a blind read");
    const note = await inner.get("notes/outbox-next");
    assert.deepEqual(note, { at: 0, kinds: null }, "the spoil survives a failed note read");
  } finally { useStore(memoryStore()); }
});

test("P19-16: the next-due note is written conditionally on the copy read", async () => {
  const { useStore, memoryStore } = await import("../netlify/lib/published.mjs");
  const connect = fakeConnect();
  await waiting(1, { connect });
  await deliverOnce();
  const inner = memoryStore();
  let spoiled = false;
  useStore({
    ...inner,
    setEntry: async (k, v, c) => {
      if (!spoiled && k === "notes/outbox-next") { spoiled = true; await inner.set(k, { at: 0, kinds: null }); }
      return inner.setEntry(k, v, c);
    },
  });
  try {
    await deliverOnce();
    assert.equal(spoiled, true, "the race the conditional write guards against was staged");
    const note = await noteGet("outbox-next");
    assert.ok(note && note.at !== 0 && Array.isArray(note.kinds), "the spoiled note was not overwritten by the stale computation; the recomputation landed instead");
  } finally { useStore(memoryStore()); }
});

/* Q-3112: the value comparison in noteNextDue could not see a spoil that
   rewrote the note with the identical { at: 0, kinds: null } value while the
   database was being asked — only the entry's etag changed — so the stale
   computation's conditional write, keyed to that newer etag, landed over the
   spoil and erased the notification. Entry versions are now compared across
   the query as well as values, so the computation restarts and the note it
   leaves is computed from state that includes the interleaved work. */
test("Q-3112: an interleaved spoil with the identical value is not overwritten by the stale note", async () => {
  const { useStore, memoryStore } = await import("../netlify/lib/published.mjs");
  const connect = fakeConnect();
  await waiting(1, { connect });
  await deliverOnce();
  const inner = memoryStore();
  await inner.set("notes/outbox-next", { at: 0, kinds: null });
  let reads = 0;
  useStore({
    ...inner,
    getEntry: async (k) => {
      if (k !== "notes/outbox-next") return inner.getEntry(k);
      reads++;
      if (reads === 2) {
        /* The spoil lands after the query, before the confirming read: the
           note is rewritten with the identical value (a new etag only), and
           the work it announces is now pending and due. The bare row is
           never claimed — claim() joins submissions — so it stays due. */
        await q("INSERT INTO outbox (kind, dedupe_key, state, next_at) VALUES ('connect.ingest', 'q3112-interleaved', 'pending', now() - interval '1 minute')");
        await inner.set(k, { at: 0, kinds: null });
      }
      return inner.getEntry(k);
    },
  });
  try {
    await deliverOnce();
    assert.ok(reads >= 2, "the interleaved spoil was staged during the note computation");
    const note = await inner.get("notes/outbox-next");
    assert.ok(note && Array.isArray(note.kinds) && note.kinds.includes("connect.ingest"),
      "the note left behind is a computed next-due note, not the stale one");
    assert.ok(note.at && Date.parse(note.at) <= Date.now() + 5000,
      "the note says the interleaved work is due now; the spoil was not erased by a stale 'nothing due'");
  } finally { useStore(memoryStore()); }
});
