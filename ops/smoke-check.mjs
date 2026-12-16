#!/usr/bin/env node
/* Live smoke checks for the public Badger Supports website — run after a publish, or on
 * their own at any time.
 *
 *   node ops/smoke-check.mjs [--base https://badgersupports-public.netlify.app]
 *
 * The base is the Netlify site the publisher deploys to. (www.badgersupports.org is still
 * served by Google Sites until Nicholas directs the move, so it is not what a publish
 * changes, and not what these checks read.)
 *
 * Every check reads the site the way a browser would: redirects are followed to the page
 * that actually answers, and the checks read that page's own headers and body. One line
 * per check, PASS or FAIL in plain words; exit 1 when anything fails.
 * Read-only: nothing here signs in, submits, or writes.
 */

const args = process.argv.slice(2);
const baseFlag = args.indexOf("--base");
const BASE = (baseFlag >= 0 ? args[baseFlag + 1] : "https://badgersupports-public.netlify.app").replace(/\/+$/, "");
const TIMEOUT_MS = 20000;

const results = [];
function report(ok, name, detail) {
  results.push({ ok, name });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${detail}`);
}

async function get(path) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(BASE + path, {
      redirect: "follow",
      signal: ctl.signal,
      headers: { "user-agent": "badger-supports-public-smoke-check" },
    });
    const body = await res.text();
    return { res, body };
  } finally {
    clearTimeout(timer);
  }
}

async function checkHome() {
  const name = "Homepage and published revision";
  try {
    const { res, body } = await get("/");
    if (res.status !== 200) return report(false, name, `the homepage answered ${res.status}, not 200.`);
    const revision = res.headers.get("x-bss-revision");
    if (!revision) return report(false, name, "the homepage carries no X-Bss-Revision header — the published revision is not stamped.");
    if (!body.includes("Badger Supports")) return report(false, name, "the homepage answered without the site's name.");
    report(true, name, `the homepage answers; the published revision is ${revision}.`);
  } catch (e) {
    report(false, name, `the homepage could not be read (${e.message}).`);
  }
}

async function checkFormsState() {
  const name = "Forms state";
  try {
    const { res, body } = await get("/api/forms/workshop-request/state");
    let parsed = null;
    try { parsed = JSON.parse(body); } catch { /* handled below */ }
    if (res.status !== 200) return report(false, name, `the forms state route answered ${res.status}, not 200.`);
    if (!parsed || parsed.ok !== true) return report(false, name, "the forms state route did not answer ok.");
    report(true, name, `the forms state route answers ok (state: ${parsed.state ?? "unknown"}).`);
  } catch (e) {
    report(false, name, `the forms state route could not be read (${e.message}).`);
  }
}

async function checkPage(path, name, mustContain) {
  try {
    const { res, body } = await get(path);
    if (res.status !== 200) return report(false, name, `${path} answered ${res.status}, not 200.`);
    if (!/text\/html/.test(res.headers.get("content-type") || "")) {
      return report(false, name, `${path} did not answer with a page.`);
    }
    if (mustContain && !body.includes(mustContain)) {
      return report(false, name, `${path} answered, but without "${mustContain}".`);
    }
    report(true, name, `${path} answers as a page.`);
  } catch (e) {
    report(false, name, `${path} could not be read (${e.message}).`);
  }
}

await checkHome();
await checkFormsState();
await checkPage("/about/what-we-do/", "About page", null);
await checkPage("/join/get-involved/", "Get Involved page, with the SPILL embed section", "badgerspill.org/embed");
await checkPage("/initiatives/housing-hub/", "Mental Health Hub page", null);
await checkPage("/resources/", "Resources page", null);
await checkPage("/search/", "Search page", null);

const failed = results.filter((r) => !r.ok);
console.log("");
console.log(failed.length === 0
  ? `Smoke check: all ${results.length} checks passed at ${BASE}.`
  : `Smoke check: ${failed.length} of ${results.length} checks FAILED at ${BASE}: ${failed.map((f) => f.name).join(", ")}.`);
process.exit(failed.length === 0 ? 0 : 1);
