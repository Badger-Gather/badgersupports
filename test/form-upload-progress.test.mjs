/* PUB-L9 — real upload progress for a form's file question: a labelled
   progress bar and a percentage while the browser can measure the upload,
   the plain text status when it cannot, and completion only once the server
   accepts the file. Source-shape scans for the browser module (in the manner
   of test/form-upload-deadline.test.mjs) plus the rendered markup; the
   behaviour in a real browser is ops/interact-uploads.mjs. Fictional files
   only. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderForm } from "../src/render/form.mjs";
import { loadContent } from "../ops/build.mjs";
import { makeT } from "../src/shared/text.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const src = read("src/client/form.js");
const start = src.indexOf("function uploader(");
const uploader = src.slice(start, src.indexOf("\nfunction ", start + 1));

test("PUB-L9: the upload reports real progress, measurable or not", () => {
  assert.match(uploader, /xhr\.upload\.addEventListener\("progress"/, "progress comes from the request's own upload events");
  assert.match(uploader, /e\.lengthComputable && e\.total > 0/, "the bar and percentage stand only when progress is measurable");
  assert.match(uploader, /t\("form\.upload\.progress", \{ name: file\.name, percent: pct \}\)/, "the measurable status carries the percentage through the text table");
  assert.match(uploader, /else say\(t\("form\.upload\.uploading", \{ name: file\.name \}\)\)/, "unmeasurable progress keeps the existing text status");
  assert.doesNotMatch(uploader, /setInterval|setTimeout/, "no timer invents progress: nothing is simulated");
});

test("PUB-L9: completion is the server's answer, never 100% sent", () => {
  assert.match(uploader, /Math\.min\(99,/, "progress events alone never show 100");
  const okAt = uploader.indexOf("statusCode >= 200 && statusCode < 300 && body.ok && body.fileId");
  const hundredAt = uploader.indexOf("bar.value = 100");
  assert.ok(okAt >= 0 && hundredAt > okAt, "the bar reaches 100 only inside the server-accepted branch");
  assert.ok(uploader.indexOf('say(t("form.upload.done"') > okAt, "the done line likewise follows the server's answer");
});

test("PUB-L9: one selection, one request; replacement aborts the old one", () => {
  assert.equal((uploader.match(/new XMLHttpRequest\(\)/g) || []).length, 1, "one request object per uploader");
  assert.equal((uploader.match(/xhr\.send\(file\)/g) || []).length, 1, "one send per selection");
  assert.match(uploader, /if \(going\) going\.abort\(\);/, "a new choice aborts the upload it replaces");
  assert.match(uploader, /uploads\.add\(q\)/, "the pending-Send set still gains the question while uploading");
  assert.match(uploader, /if \(mine === turn\) \{ going = null; uploads\.delete\(q\); onSettled\(ok\); \}/, "settling still leaves the set and reports through onSettled");
});

test("PUB-L9: the rendered file question carries a labelled progress bar", () => {
  const c = loadContent({ edits: {} });
  const t = makeT(c.text);
  const def = Object.values(c.forms).find((f) => JSON.stringify(f).includes('"type":"file"') || (f.questions || []).some((q) => q.type === "file"));
  assert.ok(def, "a form with a file question exists in the content");
  const out = String(renderForm(def, { t }));
  assert.match(out, /<progress class="upload-bar" data-upload-bar max="100" value="0" hidden aria-label="Upload progress"><\/progress>/,
    "the bar stands in the upload box, hidden until an upload is measurable, labelled from the text table");
  const registry = JSON.parse(read("content/text.json"));
  assert.equal(registry.text["form.upload.progress"].text, "Uploading {{name}}… {{percent}}%");
  assert.equal(registry.text["form.upload.progressLabel"].text, "Upload progress");
});
