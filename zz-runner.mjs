/* Start this worktree's dev server the way ops/check.mjs does — the build's
 * day frozen (today + midday UTC) — run a command against it (BASE and TODAY
 * env set), then shut down. Usage: node zz-runner.mjs <port> <cmd...> */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { startServer } from "./ops/dev-server.mjs";

const port = Number(process.argv[2]);
const cmd = process.argv.slice(3);
let today = null;
try { today = JSON.parse(fs.readFileSync(path.join(process.cwd(), ".build/report.json"), "utf8")).today || null; } catch {}
const server = await startServer({
  root: process.cwd(), port, env: { LOCAL_DB: "pglite" },
  today, now: today ? Date.parse(`${today}T12:00:00Z`) : null,
});
const child = spawn(cmd[0], cmd.slice(1), {
  stdio: "inherit",
  env: { ...process.env, BASE: `http://127.0.0.1:${port}`, ...(today ? { TODAY: today } : {}) },
});
const code = await new Promise((r) => child.on("exit", r));
server.close();
process.exit(code ?? 1);
