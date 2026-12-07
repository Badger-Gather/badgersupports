import { startServer } from "./ops/dev-server.mjs";
import { spawn } from "node:child_process";
const server = await startServer({ port: 8899, media: true, today: null, now: null });
const child = spawn(process.execPath, ["ops/a11y.mjs"], { stdio: "inherit", env: { ...process.env, BASE: "http://127.0.0.1:8899" } });
child.on("close", async (code) => { try { server.close(); } catch {} process.exit(code ?? 1); });
