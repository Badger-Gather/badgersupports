/* The browser suites check.mjs runs, and how it reads each one's report.
 *
 * A suite prints one result line per check, then its tally as its last line: "<tag>: all N passed" or
 * "<tag>: F of N failed". check.mjs fails the suite under its own name, whatever its exit status, when the report
 * has no tally line (cut, or the suite stopped early), when the tally's N differs from the result lines that
 * arrived, or when the exit status disagrees with the tally.
 *
 * The behaviour suite is twelve files, not one (13 November 2026, proposal C-40; audit item P1):
 * ops/interact.mjs had never completed a run — it stalled idle three times and printed nothing
 * until the end — so its part-groups are the ops/interact-*.mjs files below, over the shared
 * ops/interact-harness.mjs, each printing its results as they happen and tallying under its own
 * tag. A group that stalls now fails under its own name here and leaves the other groups' reports
 * standing; the order below is the original file's order.
 */
import { spawn } from "node:child_process";

const INTERACT_RESULT = /^ {2}(?:ok {2}|FAIL) /;
export const SUITES = [
  { name: "screenshots and page weight", script: "ops/shots.mjs", tag: "shots", result: /^\/\S*\s+\d+px\s+\d+ KB loaded/ },
  { name: "accessibility and the real forms", script: "ops/a11y.mjs", tag: "a11y", result: INTERACT_RESULT },
  { name: "interact: the phone menu", script: "ops/interact-menu.mjs", tag: "interact-menu", result: INTERACT_RESULT },
  { name: "interact: uploads, still going", script: "ops/interact-uploads.mjs", tag: "interact-uploads", result: INTERACT_RESULT },
  { name: "interact: the workshop form, changed under it", script: "ops/interact-workshop.mjs", tag: "interact-workshop", result: INTERACT_RESULT },
  { name: "interact: the staff page and the edit button", script: "ops/interact-staff.mjs", tag: "interact-staff", result: INTERACT_RESULT },
  { name: "interact: the events between publishes", script: "ops/interact-events.mjs", tag: "interact-events", result: INTERACT_RESULT },
  { name: "interact: resources and the staff pages", script: "ops/interact-resources.mjs", tag: "interact-resources", result: INTERACT_RESULT },
  { name: "interact: pages — FAQ, workshops, craft, rooms, team, history", script: "ops/interact-pages.mjs", tag: "interact-pages", result: INTERACT_RESULT },
  { name: "interact: the native forms", script: "ops/interact-forms.mjs", tag: "interact-forms", result: INTERACT_RESULT },
  { name: "interact: site search", script: "ops/interact-search.mjs", tag: "interact-search", result: INTERACT_RESULT },
  { name: "interact: email links", script: "ops/interact-email.mjs", tag: "interact-email", result: INTERACT_RESULT },
  { name: "interact: the safety exit", script: "ops/interact-safety.mjs", tag: "interact-safety", result: INTERACT_RESULT },
  { name: "interact: the mood check-in", script: "ops/interact-mood.mjs", tag: "interact-mood", result: INTERACT_RESULT },
];

const FAILURE = /FAIL|ERROR|SCROLLS|Error/;

/* Not spawnSync: check.mjs serves the site from its own process, and a blocked event loop never answers the browser. */
/* Every suite is killed at ten minutes (28 November 2026, testing strategy, round-2 proposal 7).
   runSuite carried no timer at all, so a stalled suite stalled the whole check for as long as
   somebody's patience lasted — the header above records the predecessor suite stalling idle three
   times; it was split into the twelve groups, never bounded. A kill resolves with no tally line,
   so judgeSuite fails the suite under its own name ("the report was cut or the suite stopped
   early"), with the TIMED OUT line below in the output saying why. Ten minutes is far beyond any
   suite's measured run; a suite at the bound is hung, not slow. */
const SUITE_TIMEOUT_MS = 10 * 60 * 1000;
export function runSuite(script, { cwd, env }) {
  return new Promise((ok) => {
    const c = spawn(process.execPath, [script], { cwd, env });
    let out = "", settled = false;
    const settle = (r) => { if (!settled) { settled = true; clearTimeout(timer); clearTimeout(hardTimer); ok(r); } };
    const timer = setTimeout(() => {
      out += `\nTIMED OUT — ${script} was killed at ${SUITE_TIMEOUT_MS / 60000} minutes (a suite still running at the bound is hung, not slow)\n`;
      try { c.kill("SIGTERM"); } catch { /* already gone */ }
    }, SUITE_TIMEOUT_MS);
    const hardTimer = setTimeout(() => { try { c.kill("SIGKILL"); } catch { /* already gone */ } }, SUITE_TIMEOUT_MS + 10000);
    c.stdout.on("data", (d) => (out += d));
    c.stderr.on("data", (d) => (out += d));
    c.on("error", (e) => settle({ status: null, out: `${out}\n${script} did not start: ${e.message}` }));
    c.on("close", (status) => settle({ status, out }));
  });
}

export function judgeSuite(suite, { status, out }) {
  const lines = out.replace(/\s+$/, "").split("\n");
  const failures = lines.filter((l) => FAILURE.test(l));
  const tally = new RegExp(`^${suite.tag}: (?:all (\\d+) passed|(\\d+) of (\\d+) failed)\\b`);
  const at = lines.findLastIndex((l) => tally.test(l));
  if (at < 0) {
    return {
      problems: [`${suite.script}: no tally line ("${suite.tag}: …") — the report was cut or the suite stopped early (exit ${status}, ${lines.length} lines arrived)`, ...failures],
      note: lines.at(-1) || "(no output)",
    };
  }
  const [, all, bad, of] = lines[at].match(tally);
  const total = Number(all ?? of);
  const failed = all ? 0 : Number(bad);
  const results = lines.filter((l) => suite.result.test(l)).length;
  const problems = [];
  if (results !== total) problems.push(`${suite.script}: its tally counts ${total} but ${results} result lines arrived`);
  if ((status === 0) !== (failed === 0)) problems.push(`${suite.script}: exit ${status} disagrees with its tally ("${lines[at]}")`);
  if (status !== 0 || failed) problems.push(...failures);
  if ((status !== 0 || failed) && !problems.length) problems.push(`${suite.script}: exit ${status}, "${lines[at]}"`);
  return { problems, note: lines[at] };
}
