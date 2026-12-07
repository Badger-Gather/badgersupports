#!/usr/bin/env node
/* The second-engine accessibility cross-check, beside the axe pass.

 *   BASE=http://127.0.0.1:8899 node ops/a11y-crosscheck.mjs
 *
 * axe-core (ops/a11y.mjs) is the gate: its findings fail the check. This
 * script runs a different engine — pa11y, whose default runner is
 * HTML_CodeSniffer — over the same built pages (the page list in
 * .build/report.json, so a build must have run first), at desktop width,
 * pages as they load. Two engines disagree by design: each catches things
 * the other does not, and the differences are the point.
 *
 * Differences from the axe pass, deliberately: the browser clock is not
 * held (the cross-check reads each page as a visitor arriving now meets
 * it), and only the desktop width is scanned — axe covers the phone
 * widths as the gate.
 *
 * REPORT ONLY. Every finding is printed and written to
 * local/a11y-crosscheck-report.json; the script exits 0 whenever the run
 * completed, whatever it found, and 1 only when the cross-check itself
 * could not run (no build to read, the browser would not start, no page
 * could be reached). Findings are triaged from the report; anything real
 * is fixed under the ordinary rules and re-checked by axe, which stays
 * the gate. The weekly run (ops/scheduled.mjs) runs this as its own stage
 * against the build the gate produced.
 *
 * The browser is the Playwright Chromium the check rig already downloads,
 * driven through puppeteer-core — pa11y's own browser download is not
 * used (PUPPETEER_SKIP_DOWNLOAD=1 when installing). */

import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import pa11y from "pa11y";
import puppeteer from "puppeteer-core";
import { chromium } from "playwright";

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const BASE = process.env.BASE || "http://127.0.0.1:8899";

let PAGES;
try {
  const report = JSON.parse(fs.readFileSync(path.join(ROOT, ".build/report.json"), "utf8"));
  PAGES = report.pages.map((p) => p.path);
} catch (e) {
  console.error(`a11y-crosscheck: could not read .build/report.json — run a build first (${e.message})`);
  process.exit(1);
}

let browser;
try {
  browser = await puppeteer.launch({
    executablePath: chromium.executablePath(),
    args: ["--no-sandbox"],
  });
} catch (e) {
  console.error(`a11y-crosscheck: could not start the browser — ${e.message}`);
  process.exit(1);
}

const report = [];
let unreachable = 0;
try {
  for (const p of PAGES) {
    const page = await browser.newPage();
    try {
      await page.setViewport({ width: 1280, height: 900 });
      const res = await pa11y(BASE + p, {
        browser,
        page,
        standard: "WCAG2AA",
        runners: ["htmlcs"],
        timeout: 60000,
      });
      const issues = res.issues.map((i) => ({ code: i.code, type: i.type, message: i.message, selector: i.selector }));
      report.push({ page: p, issues });
      console.log(`${p.padEnd(40)} ${issues.length ? issues.map((i) => `${i.code}(${i.type})`).join(", ") : "no findings"}`);
    } catch (e) {
      unreachable += 1;
      report.push({ page: p, issues: [], error: String((e && e.message) || e).split("\n")[0] });
      console.log(`${p.padEnd(40)} COULD NOT SCAN — ${String((e && e.message) || e).split("\n")[0]}`);
    } finally {
      await page.close().catch(() => {});
    }
  }
} finally {
  await browser.close().catch(() => {});
}

fs.mkdirSync(path.join(ROOT, "local"), { recursive: true });
const reportFile = path.join(ROOT, "local", "a11y-crosscheck-report.json");
fs.writeFileSync(reportFile, JSON.stringify({ when: new Date().toISOString(), engine: "pa11y (HTML_CodeSniffer), WCAG2AA", base: BASE, pages: report }, null, 2));
const total = report.reduce((n, r) => n + r.issues.length, 0);
console.log(`\ncross-check complete: ${total} findings on ${report.length} pages; ${unreachable} pages could not be scanned.`);
console.log(`report: ${path.relative(ROOT, reportFile)}`);
console.log("report-only: findings never fail this run; axe (ops/a11y.mjs) stays the gate.");
process.exit(unreachable === report.length && report.length > 0 ? 1 : 0);
