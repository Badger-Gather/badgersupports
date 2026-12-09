/* Error references (src/shared/error-reference.mjs): the two-part reference every error
   carries — an E-number naming the kind from the append-only registry, and an incident code
   naming the one occurrence, minted by the server and carried in its log line. An error the
   browser meets with no answer from the server shows the E-number alone. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { newIncidentCode, incidentCodeValid, ERROR_TYPES, typeFor, CLIENT_TYPES } from "../src/shared/error-reference.mjs";
import { freshServer, workshopAnswers, post, ORIGIN } from "./helpers.mjs";
import { handle } from "../netlify/lib/router.mjs";
import { q } from "../netlify/lib/db.mjs";
import { useAdapter } from "../netlify/lib/db.mjs";
import { ROOT, build } from "../ops/build.mjs";
import { useContent } from "../netlify/lib/content.mjs";
import { useStore, memoryStore } from "../netlify/lib/published.mjs";
import { handlePage, useDist } from "../netlify/lib/pages.mjs";

const ip = (n = 1) => ({ ip: `198.51.100.${n}` });
const get = (p, headers = {}) => new Request(ORIGIN + p, { headers: { accept: "application/json", ...headers } });
const CODE = "[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}";
const REF_IN_TEXT = new RegExp(`Reference: (E\\d{3}) · (${CODE})`);

test("incident codes are grouped Crockford Base32 and carry a working check character", () => {
  for (let i = 0; i < 200; i++) {
    const code = newIncidentCode();
    assert.match(code, new RegExp(`^${CODE}$`), code);
    assert.ok(incidentCodeValid(code), code);
  }
});

test("a mistyped incident code fails the check; a loosely typed one still reads", () => {
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  let code = newIncidentCode();
  const flat = code.replace("-", "");
  // Any single character changed, anywhere, fails.
  for (let pos = 0; pos < 8; pos++) {
    const other = alphabet[(alphabet.indexOf(flat[pos]) + 1) % 32];
    const typed = flat.slice(0, pos) + other + flat.slice(pos + 1);
    assert.equal(incidentCodeValid(typed), false, `${typed} (position ${pos})`);
  }
  // Two neighbouring characters swapped fail.
  let swapped = null;
  for (let pos = 0; pos < 7 && !swapped; pos++) {
    if (flat[pos] !== flat[pos + 1]) swapped = flat.slice(0, pos) + flat[pos + 1] + flat[pos] + flat.slice(pos + 2);
  }
  assert.ok(swapped, "a code with a swappable pair");
  assert.equal(incidentCodeValid(swapped), false, swapped);
  // Case, the hyphen, and the look-alike letters are read as meant.
  assert.ok(incidentCodeValid(code.toLowerCase()));
  assert.ok(incidentCodeValid(flat));
  assert.ok(incidentCodeValid(flat.replace(/0/g, "O").replace(/1/g, "L")));
  assert.equal(incidentCodeValid(""), false);
  assert.equal(incidentCodeValid("M3T8-2QZ"), false);
  assert.equal(incidentCodeValid(null), false);
});

test("the registry: one number per code, in its class, with the generics as the fallback", () => {
  const numbers = Object.values(ERROR_TYPES);
  assert.equal(new Set(numbers).size, numbers.length, "no number is given twice");
  for (const n of numbers) assert.match(n, /^E[123459]\d\d$/, n);
  assert.equal(typeFor("rate.limited", 429), "E501");
  assert.equal(typeFor("server.error", 500), "E900");
  assert.equal(typeFor("auth.required", 401), "E101");
  assert.equal(typeFor("staff.forbidden", 403), "E201");
  assert.equal(typeFor("form.unknown", 404), "E302");
  assert.equal(typeFor("answers.invalid", 422), "E420");
  assert.equal(typeFor("form.closed", 409), "E421");
  assert.equal(typeFor("rights.session", 401), "E115");
  assert.equal(typeFor("rights.kind", 422), "E454");
  assert.equal(typeFor("rights.state", 409), "E455");
  assert.equal(typeFor("a.code.not.yet.registered", 404), "E300");
  assert.equal(typeFor("a.code.not.yet.registered", 401), "E100");
  assert.equal(typeFor("a.code.not.yet.registered", 403), "E200");
  assert.equal(typeFor("a.code.not.yet.registered", 429), "E500");
  assert.equal(typeFor("a.code.not.yet.registered", 400), "E400");
  assert.equal(typeFor("a.code.not.yet.registered", 503), "E900");
  assert.deepEqual(CLIENT_TYPES, { network: "E503", load: "E504" });
});

test("an API error carries its reference in the body, and the log line carries both halves", async () => {
  await freshServer();
  const lines = [];
  const old = console.error;
  console.error = (...args) => lines.push(args.join(" "));
  let body;
  try {
    const res = await handle(get("/api/forms/no-such-form/state"), ip());
    assert.equal(res.status, 404);
    body = await res.json();
  } finally { console.error = old; }
  assert.equal(body.error, "form.unknown");
  const m = body.reference.match(new RegExp(`^(E\\d{3}) · (${CODE})$`));
  assert.ok(m, body.reference);
  assert.equal(m[1], "E302");
  assert.ok(incidentCodeValid(m[2]), m[2]);
  const logged = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((l) => l && l.reference === body.reference);
  assert.ok(logged, "one structured log line names the reference");
  assert.equal(logged.type, "E302");
  assert.equal(logged.code, "form.unknown");
  assert.equal(logged.status, 404);
  assert.ok(logged.route && logged.at, "the line names the route and the time");
});

test("an address the API does not have answers 404 with a reference", async () => {
  await freshServer();
  const res = await handle(get("/api/no-such-address"), ip());
  assert.equal(res.status, 404);
  const body = await res.json();
  assert.equal(body.error, "not.found");
  assert.match(body.reference, new RegExp(`^E301 · ${CODE}$`));
});

test("a form failure renders a reference: a closed form, in JSON and on the page", async () => {
  await freshServer();
  await q("INSERT INTO form_state (form_key, state, changed_by) VALUES ('workshop-request', 'closed', 'test')");
  const res = await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-er01-aaaa" })), ip());
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.equal(body.error, "form.closed");
  assert.match(body.reference, new RegExp(`^E421 · ${CODE}$`));
  const page = await (await handle(post("/api/forms/workshop-request/submit", workshopAnswers(), { json: false }), ip())).text();
  const m = page.match(REF_IN_TEXT);
  assert.ok(m, "the closed page closes with its reference");
  assert.equal(m[1], "E421");
  assert.ok(incidentCodeValid(m[2]), m[2]);
});

test("a form failure renders a reference: answers that do not fit, in JSON and on the page", async () => {
  await freshServer();
  const res = await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-er02-bbbb", name: "" })), ip());
  assert.equal(res.status, 422);
  const body = await res.json();
  assert.equal(body.error, "answers.invalid");
  assert.match(body.reference, new RegExp(`^E420 · ${CODE}$`));

  // The form changed while the tab was open: the corrected page carries the same kind of
  // reference in its error summary.
  const { serverContent, useContent } = await import("../netlify/lib/content.mjs");
  const before = serverContent().forms["workshop-request"];
  const v2 = structuredClone(before);
  v2.version = 2;
  v2.sections[0].questions.push({ id: "pronouns", type: "short", label: "Your pronouns", required: true });
  await q("INSERT INTO form_versions (form_key, version, definition, published_by) VALUES ('workshop-request', $1, $2::jsonb, 'test') ON CONFLICT (form_key, version) DO NOTHING", [before.version, JSON.stringify(before)]);
  useContent({ ...serverContent(), forms: { ...serverContent().forms, "workshop-request": v2 } });
  const page = await (await handle(post("/api/forms/workshop-request/submit", workshopAnswers(), { json: false }), ip(2))).text();
  const m = page.match(REF_IN_TEXT);
  assert.ok(m, "the corrected form's error summary closes with its reference");
  assert.equal(m[1], "E420");
  assert.ok(incidentCodeValid(m[2]), m[2]);
});

test("past the send limit, the refusal carries E501 in JSON and on the page", async () => {
  await freshServer();
  for (let i = 0; i < 40; i++) {
    const res = await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: `k-er03-${String(i).padStart(4, "0")}` })), ip(7));
    assert.equal(res.status, 200, `send ${i + 1}`);
  }
  const res = await handle(post("/api/forms/workshop-request/submit", workshopAnswers({ _key: "k-er03-over" })), ip(7));
  assert.equal(res.status, 429);
  const body = await res.json();
  assert.equal(body.error, "rate.limited");
  assert.match(body.reference, new RegExp(`^E501 · ${CODE}$`));
  const page = await (await handle(post("/api/forms/workshop-request/submit", workshopAnswers(), { json: false }), ip(7))).text();
  const m = page.match(REF_IN_TEXT);
  assert.ok(m, "the rate-limit page's notice closes with its reference");
  assert.equal(m[1], "E501");
  assert.ok(incidentCodeValid(m[2]), m[2]);
});

test("the server-error page renders a reference, and an unhandled fault answers E900", async () => {
  await freshServer();
  // A form post (no JavaScript) to a form that is not here: the deliberate error page.
  const res = await handle(post("/api/forms/no-such-form/submit", workshopAnswers(), { json: false }), ip());
  assert.equal(res.status, 404);
  const page = await res.text();
  assert.match(page, /Something went wrong/);
  const m = page.match(REF_IN_TEXT);
  assert.ok(m, "the error page closes with its reference");
  assert.equal(m[1], "E302");
  assert.ok(incidentCodeValid(m[2]), m[2]);

  // The database gone mid-answer: nothing deliberate about it, so it is the site's own error.
  useAdapter({
    kind: "broken",
    query: async () => { throw new Error("fictional outage"); },
    transaction: async (fn) => fn({ query: async () => { throw new Error("fictional outage"); } }),
    exec: async () => {},
    end: async () => {},
  });
  const down = await handle(get("/api/forms/workshop-request/state"), ip());
  assert.equal(down.status, 500);
  const downBody = await down.json();
  assert.equal(downBody.error, "server.error");
  assert.match(downBody.reference, new RegExp(`^E900 · ${CODE}$`));
  assert.ok(incidentCodeValid(downBody.reference.split(" · ")[1]));
});

test("the 404 page carries a reference minted for the visit, and is never held", async () => {
  const resources = JSON.parse(fs.readFileSync(path.join(ROOT, "content/fixtures/resources.json"))).resources;
  const cfg = { url: "https://home.badgersupports.org", keyId: "fixture", secret: "x".repeat(40), fetch: async (url, init) => ({ json: async () => ({ publicAlumniHistory: { ok: true, schema: "bss.alumni-history/1", groups: [] }, publicEvents: { ok: true, schema: 1, events: [], weekly: [] }, publicResourceExport: { ok: true, schema: 1, resources }, publicTeam: { ok: true, schema: "bss.team/1", people: [] }, publicWallNotes: { ok: true, schema: "bss.wall/1", notes: [] } }[JSON.parse(init.body).action]) }) };
  const out = path.join(ROOT, "local/test-error-reference");
  await build({ production: true, connectConfig: cfg, out, serverDir: path.join(out, "_server"), media: false, today: "2026-12-04" });
  const server = JSON.parse(fs.readFileSync(path.join(out, "_server/server.json")));
  useContent(server);
  useDist(out);
  useStore(memoryStore());
  const res = await handlePage(new Request("https://site.test/no-such-page/"), { today: "2026-12-04" });
  assert.equal(res.status, 404);
  assert.equal(res.headers.get("cache-control"), "no-store", "a held copy would hand this visit's code to the next visitor");
  const page = await res.text();
  assert.match(page, /We couldn&#39;t find that page/);
  const m = page.match(REF_IN_TEXT);
  assert.ok(m, "the 404 page closes with its reference");
  assert.equal(m[1], "E301");
  assert.ok(incidentCodeValid(m[2]), m[2]);
});

test("the browser closes its error lines with the reference", () => {
  const read = (f) => fs.readFileSync(new URL(`../src/client/${f}`, import.meta.url), "utf8");
  const form = read("form.js");
  assert.match(form, /withReference\(t\("form\.status\.network"\), CLIENT_TYPES\.network\)/, "a send with no answer shows the type alone");
  assert.match(form, /withReference\(t\("form\.status\.rateLimited"\), body\.reference\)/, "the server's reference rides its answer");
  assert.match(form, /withReference\(t\("form\.status\.serverError"\), body\.reference\)/);
  assert.match(form, /t\("error\.reference", \{ id: body\.reference \}\)/, "answers that do not fit leave the reference on the status line");
  for (const f of ["search.js", "campus-events.js", "resources.js", "courses.js", "mood.js"]) {
    assert.match(read(f), /CLIENT_TYPES\.(load|network)/, `${f} names its client type`);
    assert.match(read(f), /t\("error\.reference"/, `${f} closes its failure line with the label`);
  }
  for (const f of ["rights.js", "staff-signin.js", "staff.js", "edit.js"]) {
    assert.match(read(f), /CLIENT_TYPES/, `${f} names its client type`);
    assert.match(read(f), /withReference\(/, `${f} closes its failure lines with the reference`);
  }
});

test("every error code the functions can throw has its own registry row", () => {
  const lib = new URL("../netlify/lib/", import.meta.url);
  const thrown = new Set();
  for (const f of fs.readdirSync(lib).filter((n) => n.endsWith(".mjs"))) {
    const src = fs.readFileSync(new URL(f, lib), "utf8");
    for (const m of src.matchAll(/HttpError\(\d+, "([a-z0-9.-]+)"/g)) thrown.add(m[1]);
  }
  assert.ok(thrown.size > 30, `the scan found the codes (${thrown.size})`);
  for (const code of thrown) assert.ok(ERROR_TYPES[code], `${code} is thrown but has no registry row`);
});
