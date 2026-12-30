/* gitleaks — the standing secrets scan.
 *
 * WHAT THIS IS. gitleaks (https://github.com/gitleaks/gitleaks, MIT) scans this
 * repository's git history for secrets — API keys, tokens, private keys — the
 * class no diff reviewer ever sees, because it only looks at what changed.
 * The scan runs entirely on this machine: gitleaks is a local binary, the code
 * and its history never leave the repository, and every value it prints is
 * redacted (--redact), so a finding names a file, a line and a rule, never the
 * secret itself.
 *
 * HOW IT IS WIRED. ops/check.mjs calls gitleaksReport() on every full run and
 * prints what it finds under its own heading. Report only, like the rest of
 * the suite: checks report, they never block. Run on its own —
 * `node ops/gitleaks.mjs` — the same scan keeps
 * gitleaks' own verdict and exits 1 when it finds a leak, which is the form a
 * pre-push hook or a CI step would use.
 *
 * THE BINARY. gitleaks is not an npm dependency. The scan looks for it at
 * $GITLEAKS_BIN, then on PATH. When neither is there the run says so, out
 * loud, and reports nothing else: a scan that did not run is never a clean
 * scan. Install: brew install gitleaks, or the release binary from
 * https://github.com/gitleaks/gitleaks/releases (the version this wiring was
 * verified against is recorded in docs/REVIEW-TOOLS.md).
 *
 * THE CONFIG. .gitleaks.toml at the repository root extends the default
 * ruleset; it adds no allowlist of its own. A finding that is a fixture or a
 * documented example is recorded per-finding in .gitleaksignore by its
 * fingerprint, in its own commit, with the reason beside it — never by
 * widening a rule.
 */

import { spawnSync } from "node:child_process";
import { finish } from "./finish.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import url from "node:url";

export function gitleaksBinary() {
  const candidates = [process.env.GITLEAKS_BIN, "gitleaks"].filter(Boolean);
  for (const bin of candidates) {
    const r = spawnSync(bin, ["version"], { encoding: "utf8" });
    if (!r.error && r.status === 0) return { bin, version: (r.stdout || "").trim() };
  }
  return null;
}

/* Scan the history reachable from HEAD. Returns
 * { available, version, findings: [{file, line, rule, commit}], note }.
 * findings carry no secret values: the JSON report is written by a
 * --redact run and the value fields are dropped here regardless. */
export function gitleaksReport(root) {
  const found = gitleaksBinary();
  if (!found) {
    return {
      available: false, version: null, findings: [],
      note: "gitleaks is not installed on this machine (looked at $GITLEAKS_BIN and PATH), so the secrets scan DID NOT RUN — that is not a clean scan. Install per docs/REVIEW-TOOLS.md.",
    };
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gitleaks-"));
  const reportPath = path.join(dir, "report.json");
  try {
    const r = spawnSync(found.bin, [
      "git", "--redact", "--no-banner", "--log-opts", "HEAD",
      "--report-format", "json", "--report-path", reportPath, root,
    ], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 60 * 60 * 1000 });
    let raw = [];
    let reportBroken = false;
    const reportExists = fs.existsSync(reportPath);
    try { raw = JSON.parse(fs.readFileSync(reportPath, "utf8")) || []; }
    catch {
      /* No report file: gitleaks writes none when it finds nothing. A report
       * file that exists but cannot be read is a different thing: the run's
       * result is unknown, and unknown is not clean. */
      reportBroken = reportExists;
    }
    /* An exit of 1 says findings were found; with no readable report they
       cannot be named, so the run is not trusted either. */
    if (reportBroken || (r.status === 1 && !reportExists)) {
      return { available: true, failed: true, version: found.version, findings: [], note: "gitleaks reported findings but its report could not be read, so this run's result is not trusted: a scan whose findings cannot be read is not a clean scan" };
    }
    if (r.status !== 0 && r.status !== 1) {
      const why = r.error && r.error.code === "ETIMEDOUT"
        ? "gitleaks did not finish inside the one-hour bound, so this run's result is not trusted: a scan that did not finish is not a clean scan"
        : `gitleaks exited ${r.status}, so this run's result is not trusted: ${String(r.stderr || "").replace(/\x1b\[[0-9;]*m/g, "").trim().split("\n").slice(-2).join(" ")}`;
      return { available: true, failed: true, version: found.version, findings: [], note: why };
    }
    const findings = raw.map((f) => ({
      file: f.File, line: f.StartLine, rule: f.RuleID, commit: String(f.Commit || "").slice(0, 8),
    }));
    return {
      available: true, version: found.version, findings,
      note: findings.length
        ? `${findings.length} finding(s) in the history reachable from HEAD — each is a claim to verify (a real secret, a test fixture, or a documented example), in that order of urgency.`
        : "no findings in the history reachable from HEAD.",
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/* The report lines check.mjs prints: one summary line, then each finding as
 * file:line, rule, commit — never a value. */
export function gitleaksLines(root) {
  const r = gitleaksReport(root);
  if (!r.available) return [`gitleaks: ${r.note}`];
  const lines = [`gitleaks ${r.version}: ${r.note}`];
  for (const f of r.findings.slice(0, 50)) lines.push(`gitleaks: ${f.file}:${f.line} — ${f.rule} (commit ${f.commit})`);
  if (r.findings.length > 50) lines.push(`gitleaks: …and ${r.findings.length - 50} more finding(s)`);
  return lines;
}

if (process.argv[1] && path.resolve(process.argv[1]) === url.fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
  const r = gitleaksReport(root);
  if (!r.available) { console.log(`gitleaks: ${r.note}`); finish(2); }
  else if (r.failed) { console.log(`gitleaks ${r.version}: ${r.note}`); finish(2); }
  else {
    console.log(`gitleaks ${r.version}: ${r.note}`);
    for (const f of r.findings.slice(0, 50)) console.log(`gitleaks: ${f.file}:${f.line} \u2014 ${f.rule} (commit ${f.commit})`);
    if (r.findings.length > 50) console.log(`gitleaks: \u2026and ${r.findings.length - 50} more finding(s)`);
    finish(r.findings.length ? 1 : 0);
  }
}
