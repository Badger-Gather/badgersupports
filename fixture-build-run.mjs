/* Fixture build runner for the single-source before/after pair: builds with the collision
   fixture (media off, as the test suites build), printing the build's own log lines and,
   on success, the words the built home page carries for the skip link. */
import fs from "node:fs";
import path from "node:path";
import { build, ROOT } from "./ops/build.mjs";

const shared = await import("./src/shared/edits.mjs");
const fixture = JSON.parse(fs.readFileSync(path.join(ROOT, "..", "single-source-fixture.json"), "utf8"));
const args = {
  out: path.join(ROOT, "local", "fixture-build"),
  serverDir: path.join(ROOT, "local", "fixture-build", "_server"),
  media: false,
  today: "2026-12-03",
  edits: shared.readEditsFile(fixture),
  log: (line) => { if (/edit/i.test(line)) console.log(`log: ${line}`); },
};
if (shared.readEditsFloors) args.editsFloors = shared.readEditsFloors(fixture);
try {
  const r = await build(args);
  const html = fs.readFileSync(path.join(args.out, "index.html"), "utf8");
  const skip = html.match(/<a[^>]*class="skip"[^>]*>([^<]*)<\/a>/) || html.match(/(Skip to[^<]*)</);
  console.log(`BUILD FINISHED — ${r.pages.length} pages built.`);
  console.log(`The built home page's skip link says: "${skip ? skip[1] : "(not found)"}"`);
  console.log("The files themselves say: \"Skip to Content\" (content/text.json, page.skip).");
} catch (e) {
  console.log("BUILD REFUSED — nothing was built:");
  console.log(e.message);
  process.exitCode = 1;
}
