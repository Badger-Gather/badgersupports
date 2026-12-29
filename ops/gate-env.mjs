/* gate-env — the pinned verification environment, the verdict record, and the reuse rule.
 * One shape in all three site repositories; the per-site declaration is ops/gate-env.json.
 *
 * A gate verdict is evidence about a tree only if the room it ran in is part of the
 * record. This module makes the room part of the record:
 *
 *   1. THE PIN. ops/gate-env.json declares the environment a verdict may rest on: the
 *      Playwright version (which must equal the lockfile's), the browsers path, the
 *      Node floor, the TMPDIR discipline (set, disk-backed, never /tmp), the proxy
 *      discipline (gate runs run with the proxy variables stripped), the timezone the
 *      rigs hold, and the clock discipline (rigs hold the day; suites read the rig's
 *      day, never the wall clock). A run verifies the pin before it starts and prints
 *      the result. A violation never changes the gate's own verdict rules — gates
 *      report, they do not block on the room — it stamps the recorded verdict
 *      PROVISIONAL, and a provisional verdict is never reusable.
 *
 *   2. THE VERDICT RECORD. ops/_gate-verdicts.json (machine-local scratch, gitignored,
 *      like ops/_last-full-run.json) is written when a full run STARTS, with status
 *      "running", and overwritten when it ends. A run killed mid-flight leaves the
 *      "running" record behind: an interrupted run is visible as one, and the absence
 *      of a verdict can never be mistaken for a pass. The record's key is
 *      sha256(tree manifest · suite version · pin · mode), so a verdict names the exact
 *      tree, the exact suites and the exact room it was earned in.
 *
 *   3. THE TREE MANIFEST. A hash of HEAD plus every tracked file's content, computed
 *      before and after a full run, excluding the files the repo's own build rewrites
 *      every run (declared in the pin, measured per repo). If the tree changed during
 *      the run, the printed verdict stands for what the run saw, but the record is
 *      stamped INVALIDATED: it cannot be cited as evidence about this tree. One writer
 *      per tree is the operating rule; the manifest is how a second writer is detected
 *      instead of debated.
 *
 *   4. COMPLETENESS. The runners diff the steps they selected against the steps that
 *      reported, through this module's missingVerdicts(). A shortfall prints INCOMPLETE
 *      and fails the run: a partial run is a report about a part, never a verdict about
 *      the whole.
 *
 *   5. REUSE. A result recorded against an unchanged tree, commit and suite version is
 *      cited, not re-run; the verdict key is what makes "unchanged" checkable instead
 *      of a judgement call:
 *        node ops/gate-env.mjs reuse [--mode=<mode>]
 *      prints the recorded verdict when a complete, pin-clean, un-invalidated record
 *      exists for the current key — for SPILL, for every half of its gate — and
 *      otherwise prints which component changed (tree, suites, pin, mode) or that the
 *      only record is an interrupted run. The runners' --reuse flag does the same from
 *      inside the gate command. Reuse is a citation, not a shortcut: it names the run,
 *      the time and the key it rests on.
 *
 * Calibrations do not run through this module, and their standing rule binds every
 * verdict this module records: a calibration is never run under a timeout that can
 * kill it, and never concurrently with anything that reads the tree — a killed
 * calibration leaves the tree broken for every later verdict, this module's included.
 */

import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import os from "node:os";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";

const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");

export const VERDICTS_REL = "ops/_gate-verdicts.json";

/* ---------------------------------------------------------------- the pin */

export function loadPin(root) {
  const p = path.join(root, "ops", "gate-env.json");
  const pin = JSON.parse(fs.readFileSync(p, "utf8"));
  if (pin.schema !== "gate-env/1") throw new Error(`ops/gate-env.json: unknown schema '${pin.schema}'`);
  return pin;
}

export function pinHash(root) {
  return sha256(fs.readFileSync(path.join(root, "ops", "gate-env.json")));
}

/* ------------------------------------------------------- environment facts */

const PROXY_VARS = ["http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "all_proxy", "NODE_USE_ENV_PROXY"];

function expandHome(p) {
  if (!p) return p;
  return p.startsWith("~/") ? path.join(os.homedir(), p.slice(2)) : p;
}

function lockfilePlaywright(root) {
  try {
    const lock = JSON.parse(fs.readFileSync(path.join(root, "package-lock.json"), "utf8"));
    const pkgs = lock.packages || {};
    return (pkgs["node_modules/playwright"] || pkgs["node_modules/playwright-core"] || {}).version || null;
  } catch { return null; }
}

function chromiumExecutable(root, browsersPath) {
  /* Ask the repo's own playwright-core where its Chromium lives under the given
   * browsers path — the revision is whatever the installed version names, never a
   * number restated here that can drift from the library. */
  const core = path.join(root, "node_modules", "playwright-core");
  if (!fs.existsSync(core)) return { error: "playwright-core is not installed in this tree (node_modules missing)" };
  const script = `const { chromium } = require(${JSON.stringify(core)}); console.log(chromium.executablePath());`;
  try {
    const out = execFileSync(process.execPath, ["-e", script], {
      encoding: "utf8",
      env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: browsersPath },
    }).trim();
    return { path: out };
  } catch (e) { return { error: `playwright-core could not name its Chromium: ${String(e.message || e).split("\n")[0]}` }; }
}

export function preflight(root, pin, env = process.env) {
  const problems = [];
  const facts = {};

  /* Node floor, e.g. ">=20.11". */
  const m = /^>=\s*(\d+)\.(\d+)(?:\.(\d+))?$/.exec(String(pin.node || ""));
  facts.node = process.version;
  if (m) {
    const [maj, min] = process.versions.node.split(".").map(Number);
    if (maj < Number(m[1]) || (maj === Number(m[1]) && min < Number(m[2])))
      problems.push(`node ${process.version} is below the pin's floor ${pin.node}`);
  } else if (pin.node && process.version !== pin.node) {
    problems.push(`node ${process.version} is not the pin's ${pin.node}`);
  }

  /* Playwright: the pin must equal the lockfile, and the lockfile is the repo's own
   * declaration — a pin that disagrees with it is a stale pin, named as one. */
  facts.playwrightLockfile = lockfilePlaywright(root);
  facts.playwrightPin = pin.playwright || null;
  if (!facts.playwrightLockfile) problems.push("package-lock.json names no playwright version — the pin cannot be verified");
  else if (pin.playwright && facts.playwrightLockfile !== pin.playwright)
    problems.push(`playwright pin ${pin.playwright} does not match the lockfile's ${facts.playwrightLockfile} — the pin is stale or the lockfile moved; reconcile them deliberately`);

  /* Browsers: the path the pin names must hold the Chromium the installed
   * playwright asks for. */
  const browsersPath = expandHome(env.PLAYWRIGHT_BROWSERS_PATH || pin.browsersPath || "") || path.join(os.homedir(), ".cache", "ms-playwright");
  facts.browsersPath = browsersPath;
  facts.browsersPathSource = env.PLAYWRIGHT_BROWSERS_PATH ? "PLAYWRIGHT_BROWSERS_PATH" : (pin.browsersPath ? "pin" : "playwright default");
  const exe = chromiumExecutable(root, browsersPath);
  if (exe.error) problems.push(exe.error);
  else {
    facts.chromium = exe.path;
    if (!fs.existsSync(exe.path)) problems.push(`the pinned browsers path does not hold the Chromium this playwright names: ${exe.path} is missing — browser suites would not run, or would run a different browser`);
  }

  /* TMPDIR: set, disk-backed, never /tmp. /tmp on the gate machines is a small tmpfs
   * that fills mid-gate; the discipline is the same on any machine whose temp
   * directory cannot hold a full run's scratch. */
  const tmp = env.TMPDIR || "";
  facts.tmpdir = tmp || `(unset — the OS default, ${os.tmpdir()})`;
  if (!tmp) problems.push("TMPDIR is unset: suite scratch would land in the OS temp directory, outside the pin's discipline");
  else if (tmp === "/tmp" || tmp.startsWith("/tmp/")) problems.push(`TMPDIR is ${tmp}: /tmp is out of the pin's discipline (small tmpfs; fills mid-gate) — use a disk-backed directory under the workspace`);
  else if (!fs.existsSync(tmp)) problems.push(`TMPDIR ${tmp} does not exist`);
  else {
    try {
      const probe = path.join(tmp, `.gate-env-probe-${process.pid}`);
      fs.writeFileSync(probe, "ok");
      fs.unlinkSync(probe);
    } catch (e) { problems.push(`TMPDIR ${tmp} is not writable: ${e.message}`); }
  }

  /* Proxy: gate runs run with the proxy variables stripped. A run that inherits them
   * is in a different room: a proxy refusing an external load fails browser suites
   * shaped exactly like product defects. */
  const present = PROXY_VARS.filter((v) => env[v]);
  facts.proxyPresent = present;
  if (pin.proxy === "stripped" && present.length)
    problems.push(`proxy variables are set (${present.join(", ")}): the pin's room has them stripped — external loads in browser suites would fail shaped like product defects`);

  /* Timezone: a fact unless the shell contradicts the pin outright. The rigs set
   * their own zone; a shell exporting a different one is a different room. */
  facts.tz = env.TZ || "(unset — rigs set their own)";
  if (env.TZ && pin.timezone && env.TZ !== pin.timezone)
    problems.push(`TZ is ${env.TZ}; the pin's rigs hold ${pin.timezone}`);

  /* SPILL's test database: embedded-postgres unpacks into the temp directory, so on a
   * /tmp-class TMPDIR the pinned room is PGlite (the overnight gates' own practice). */
  if (pin.testDb === "pglite-when-tmpdir-cannot-hold-embedded-postgres") {
    facts.spillTestDb = env.SPILL_TEST_DB || "(unset — embedded-postgres)";
    const tmpCannotHold = !tmp || tmp === "/tmp" || tmp.startsWith("/tmp/");
    if (tmpCannotHold && env.SPILL_TEST_DB !== "pglite")
      problems.push("SPILL_TEST_DB is not pglite and TMPDIR cannot hold embedded-postgres: the test runner would unpack PostgreSQL into the OS temp directory — set SPILL_TEST_DB=pglite or a disk-backed TMPDIR");
  }

  /* Git facts: recorded, never a problem — the manifest below is where tree state
   * becomes evidence. */
  try {
    facts.head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
    const status = execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).trim();
    facts.dirtyEntries = status ? status.split("\n").filter((l) => !l.includes("_gate-verdicts.json")).length : 0;
  } catch { facts.head = "(not a git tree)"; facts.dirtyEntries = null; }

  return { ok: problems.length === 0, problems, facts };
}

/* ---------------------------------------------------------- tree manifest */

function excluded(rel, pin) {
  if (rel === VERDICTS_REL) return true;
  for (const x of pin.manifestExclude || []) {
    if (x.endsWith("/")) { if (rel.startsWith(x)) return true; }
    else if (rel === x) return true;
  }
  return false;
}

function hashEntry(root, rel) {
  const p = path.join(root, rel);
  try {
    const st = fs.lstatSync(p);
    if (st.isSymbolicLink()) return `link:${fs.readlinkSync(p)}`;
    if (!st.isFile()) return "non-file";
    if (st.size > 8 * 1024 * 1024) return `large:${st.size}`;
    return sha256(fs.readFileSync(p));
  } catch { return "unreadable"; }
}

const SOURCEISH = /\.(mjs|js|json|css|html|md|sql|toml|txt|py|sh)$/;

export function manifestHash(root, pin) {
  const h = crypto.createHash("sha256");
  let head = "";
  try { head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(); } catch { /* not a git tree */ }
  h.update(`HEAD ${head}\n`);
  const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean).sort();
  for (const rel of tracked) {
    if (excluded(rel, pin)) continue;
    h.update(`${rel}\0${hashEntry(root, rel)}\n`);
  }
  /* Untracked source-shaped files join by name and content: a file a suite could read
   * that appears or changes mid-run is a tree change. Scratch (pycache, local build
   * dirs, the verdict file) is not source and is not counted. */
  try {
    const untracked = execFileSync("git", ["status", "--porcelain", "-z"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean);
    for (const entry of untracked) {
      if (!entry.startsWith("?? ")) continue;
      const rel = entry.slice(3);
      if (excluded(rel, pin) || rel.includes("__pycache__") || rel.startsWith("local/") || rel.startsWith("dist/")) continue;
      if (!SOURCEISH.test(rel)) continue;
      h.update(`?? ${rel}\0${hashEntry(root, rel)}\n`);
    }
  } catch { /* status unavailable: the tracked manifest still stands */ }
  return h.digest("hex");
}

export function suiteVersion(root, pin) {
  /* pin.suiteFiles entries are files, or directories (trailing "/") whose direct
   * files all count — the suites live in ops/ and ops/gates/, and enumerating a
   * hundred suite files in the pin would rot. The verdict record itself never
   * counts: it changes every run by design. */
  const files = new Set();
  for (const entry of pin.suiteFiles || []) {
    if (entry.endsWith("/")) {
      let names = [];
      try { names = fs.readdirSync(path.join(root, entry)); } catch { /* missing dir hashes as its own absence below */ }
      if (!names.length) files.add(`${entry}(missing)`);
      for (const n of names.sort()) {
        const rel = entry + n;
        if (rel === VERDICTS_REL || rel.includes(".tmp-")) continue;
        try { if (fs.statSync(path.join(root, rel)).isFile()) files.add(rel); } catch { /* vanished mid-read */ }
      }
    } else files.add(entry);
  }
  const h = crypto.createHash("sha256");
  for (const rel of [...files].sort()) {
    let body = "missing";
    try { body = fs.readFileSync(path.join(root, rel)); } catch { /* a missing suite file is itself a version fact */ }
    h.update(`${rel}\0${sha256(body)}\n`);
  }
  return h.digest("hex");
}

export function verdictKey(parts) {
  return sha256([parts.mode, parts.tree, parts.suite, parts.pin].join("\n"));
}

/* --------------------------------------------------------- verdict record */

function readRecords(root) {
  try {
    const doc = JSON.parse(fs.readFileSync(path.join(root, VERDICTS_REL), "utf8"));
    return doc && typeof doc === "object" && doc.records ? doc : { records: {} };
  } catch { return { records: {} }; }
}

function writeRecords(root, doc) {
  const p = path.join(root, VERDICTS_REL);
  const tmp = `${p}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(doc, null, 1) + "\n");
  fs.renameSync(tmp, p);
}

export function beginRecord(root, key, parts, facts) {
  const doc = readRecords(root);
  doc.records[key] = {
    key, parts, status: "running",
    startedAt: new Date().toISOString(),
    head: facts.head || null, pinOkAtStart: facts.pinOk !== false,
  };
  writeRecords(root, doc);
}

export function finishRecord(root, key, result) {
  const doc = readRecords(root);
  const prior = doc.records[key] || { key };
  doc.records[key] = {
    ...prior, ...result, key,
    status: result.invalidated ? "invalidated" : "complete",
    endedAt: new Date().toISOString(),
  };
  writeRecords(root, doc);
  return doc.records[key];
}

export function lookupRecord(root, key) {
  return readRecords(root).records[key] || null;
}

export function allRecords(root) {
  return Object.values(readRecords(root).records);
}

/* Why a key has no reusable verdict, when it doesn't: name the component that moved,
 * from the nearest recorded key that shares the most components. */
export function reuseDiagnosis(root, parts) {
  const key = verdictKey(parts);
  const rec = lookupRecord(root, key);
  if (rec) {
    if (rec.status === "running") return { reusable: false, key, reason: `a run with this exact key started at ${rec.startedAt} and never recorded a verdict — it was interrupted, and an interrupted run is not a verdict` };
    if (rec.status === "invalidated") return { reusable: false, key, reason: `the recorded run for this key was INVALIDATED (${rec.invalidateReason || "the tree changed during the run"}) — it cannot be cited` };
    if (!rec.pinOk) return { reusable: false, key, reason: "the recorded run's environment violated the pin (PROVISIONAL) — a provisional verdict is never reusable" };
    if (rec.complete === false) return { reusable: false, key, reason: `the recorded run was INCOMPLETE (no verdict from: ${(rec.missing || []).join(", ") || "unnamed steps"}) — an incomplete run is not reusable` };
    return { reusable: true, key, record: rec };
  }
  const mine = { tree: parts.tree, suite: parts.suite, pin: parts.pin, mode: parts.mode };
  let best = null;
  for (const r of allRecords(root)) {
    if (!r.parts) continue;
    const same = Object.keys(mine).filter((k) => r.parts[k] === mine[k]);
    if (!best || same.length > best.same.length) best = { same, record: r };
  }
  if (best && best.record.status === "complete") {
    const moved = Object.keys(mine).filter((k) => !best.same.includes(k));
    const names = { tree: "the tree", suite: "the suite version", pin: "the environment pin", mode: "the run mode" };
    return { reusable: false, key, reason: `no verdict for this exact key; the nearest recorded verdict (started ${best.record.startedAt}) differs in ${moved.map((k) => names[k]).join(" and ") || "nothing — but its key still differs"}` };
  }
  return { reusable: false, key, reason: "no verdict has been recorded for this tree, suite version, pin and mode" };
}

/* ------------------------------------------------------------ completeness */

export function missingVerdicts(expected, reported) {
  const rep = reported instanceof Set ? reported : new Set(reported);
  return [...new Set(expected)].filter((x) => !rep.has(x)).sort();
}

/* -------------------------------------------------------------- gate run */

export function createGateRun(root, { mode, record = true } = {}) {
  const pin = loadPin(root);
  const pf = preflight(root, pin);
  const parts = {
    mode,
    tree: manifestHash(root, pin),
    suite: suiteVersion(root, pin),
    pin: pinHash(root),
  };
  const key = verdictKey(parts);
  const started = Date.now();
  if (record) beginRecord(root, key, parts, { head: pf.facts.head, pinOk: pf.ok });

  return {
    pin, preflight: pf, parts, key,
    printPreflight() {
      console.log(`\ngate environment — the pin in ops/gate-env.json (${pf.ok ? "satisfied" : "VIOLATED — this run's verdict will be recorded PROVISIONAL and is not reusable"})`);
      console.log(`         node ${pf.facts.node} · playwright ${pf.facts.playwrightLockfile || "?"} (pin ${pf.facts.playwrightPin || "—"}) · chromium ${pf.facts.chromium || "unresolved"}`);
      console.log(`         browsers from ${pf.facts.browsersPathSource}: ${pf.facts.browsersPath} · TMPDIR ${pf.facts.tmpdir} · tree ${String(pf.facts.head || "").slice(0, 8)}${pf.facts.dirtyEntries ? ` (${pf.facts.dirtyEntries} uncommitted entr${pf.facts.dirtyEntries === 1 ? "y" : "ies"})` : " (clean)"}`);
      for (const p of pf.problems) console.log(`         PIN: ${p}`);
    },
    /* The --reuse path for a runner: print the recorded verdict and exit with its
     * standing, or print why none applies and exit 2 without running anything. */
    reuseOrExit(exit = (code) => process.exit(code)) {
      /* The pin's reuseModes name the modes that together constitute this repo's
       * reusable verdict (SPILL: both halves of its gate; the others: the one
       * decisive full mode) — --reuse answers for those, whatever mode this
       * invocation itself would have run. */
      const modes = (pin.reuseModes && pin.reuseModes.length) ? pin.reuseModes : [mode];
      const results = (modes.length ? modes : [mode]).map((m) => reuseDiagnosis(root, { ...parts, mode: m }));
      const bad = results.find((r) => !r.reusable);
      if (bad) {
        console.log(`\n--reuse: no reusable verdict — ${bad.reason}. Nothing was run.`);
        exit(2);
        return false;
      }
      for (const r of results) {
        const rec = r.record;
        console.log(`\n--reuse: citing the recorded verdict for ${rec.parts.mode} — ${rec.pass ? "PASSED" : "FAILED"} (run started ${rec.startedAt}, ${rec.durationSec != null ? `${rec.durationSec}s` : "duration unrecorded"}, tree ${String(rec.parts.tree).slice(0, 12)}…, key ${String(r.key).slice(0, 12)}…).`);
        console.log("         The citation rests on the verdict key: same tree manifest, same suite version, same environment pin. It is the recorded run's verdict, not a new one.");
      }
      exit(results.every((r) => r.record.pass) ? 0 : 1);
      return true;
    },
    finish({ pass, missing = [], summary = "" } = {}) {
      if (!record) return null;
      const after = manifestHash(root, pin);
      const invalidated = after !== parts.tree;
      const rec = finishRecord(root, key, {
        pass: Boolean(pass) && !invalidated,
        complete: missing.length === 0,
        missing,
        pinOk: pf.ok,
        invalidated,
        invalidateReason: invalidated ? "the tree manifest changed during the run" : undefined,
        durationSec: Math.round((Date.now() - started) / 1000),
        summary,
      });
      if (invalidated)
        console.log("\ngate-env: THE TREE CHANGED DURING THIS RUN (its manifest differs from the one this run started on). The verdict above stands for what the run saw, but its record is INVALIDATED and cannot be cited for this tree. One writer per tree is the rule; the manifest is how a second writer is detected.");
      else if (missing.length)
        console.log(`\ngate-env: verdict recorded as INCOMPLETE — ${missing.length} step(s) returned no verdict (${missing.join(", ")}). An incomplete run is not reusable.`);
      else
        console.log(`\ngate-env: verdict recorded (key ${String(key).slice(0, 12)}…, ${rec.pass ? "passed" : "failed"}${pf.ok ? "" : ", PROVISIONAL — pin violated"}). Cite it with \`node ops/gate-env.mjs reuse\` while the tree, suites and pin are unchanged.`);
      return rec;
    },
  };
}

/* ------------------------------------------------------------------- CLI */

const isMain = process.argv[1] && path.resolve(process.argv[1]) === url.fileURLToPath(import.meta.url);
if (isMain) {
  const root = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
  const cmd = process.argv[2] || "pin";
  const modeArg = (process.argv.find((a) => a.startsWith("--mode=")) || "").split("=")[1] || null;
  const pin = loadPin(root);
  if (cmd === "pin") {
    const pf = preflight(root, pin);
    console.log(JSON.stringify({ pin, preflight: pf }, null, 1));
    process.exit(pf.ok ? 0 : 1);
  } else if (cmd === "manifest") {
    console.log(manifestHash(root, pin));
  } else if (cmd === "reuse") {
    const parts = { mode: modeArg || (pin.reuseModes || ["full"])[0], tree: manifestHash(root, pin), suite: suiteVersion(root, pin), pin: pinHash(root) };
    const modes = modeArg ? [modeArg] : (pin.reuseModes || [parts.mode]);
    let allOk = true;
    for (const m of modes) {
      const d = reuseDiagnosis(root, { ...parts, mode: m });
      if (d.reusable) {
        const rec = d.record;
        console.log(`${m}: REUSABLE — ${rec.pass ? "PASSED" : "FAILED"}, recorded from the run started ${rec.startedAt} (${rec.durationSec != null ? `${rec.durationSec}s` : "duration unrecorded"}), key ${String(d.key).slice(0, 12)}….`);
        if (!rec.pass) allOk = false;
      } else {
        console.log(`${m}: not reusable — ${d.reason}`);
        allOk = false;
      }
    }
    process.exit(allOk ? 0 : 1);
  } else {
    console.error(`gate-env: unknown command '${cmd}' — pin | manifest | reuse [--mode=<mode>]`);
    process.exit(2);
  }
}
