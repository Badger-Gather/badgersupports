/* Q-1459: manifest-original downloads and linked-photo records in ops/media.mjs.
   fetch is stubbed in every test — nothing here touches the network.
   T13-5: fetchOriginal fetched with no deadline and buffered the body with arrayBuffer().
   DS-31 / T13-6: fetchLink checked the 25 MB limit from Content-Length, then buffered the
     whole body before checking its length — the limit is now enforced while reading.
   T13-7: fetchOriginal always wrote to the constant ORIG, never the caller's originalsDir.
   T13-8: buildLinks wrote a linked photo's .json record only when its image file was
     missing, so a cached image with a missing or stale record kept serving placeholder
     dimensions and hash through linkPlaceholders. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import sharp from "sharp";
import { ROOT } from "../ops/build.mjs";
import { buildLinks, fetchOriginal, linkPlaceholders } from "../ops/media.mjs";
import { photoRef } from "../src/render/media.mjs";

const DIR = path.join(ROOT, "local", "test-media-download");
const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const realFetch = globalThis.fetch;

test.after(() => {
  globalThis.fetch = realFetch;
  fs.rmSync(DIR, { recursive: true, force: true });
  fs.rmSync(path.join(ROOT, "local", "media-originals", "q1459-orig.jpg"), { force: true });
});

/* A fetch Response stand-in whose body is read through a reader, chunk by chunk,
   so a test can see how many chunks a download actually pulled. */
function stubResponse(chunks, { type = "image/png", length = null, onRead = null } = {}) {
  const all = Buffer.concat(chunks);
  return {
    ok: true,
    status: 200,
    headers: { get: (n) => (n === "content-type" ? type : n === "content-length" ? length : null) },
    body: {
      getReader() {
        let i = 0;
        return {
          async read() {
            if (i >= chunks.length) return { done: true };
            onRead?.(i);
            return { done: false, value: chunks[i++] };
          },
          async cancel() {},
        };
      },
    },
    arrayBuffer: async () => all.buffer.slice(all.byteOffset, all.byteOffset + all.byteLength),
  };
}

test("a manifest original is fetched under a deadline and saved in the selected originals directory", async () => {
  const buf = Buffer.from("q1459 original bytes");
  const item = {
    id: "m-q1459",
    source: "https://example.org/orig.jpg",
    sourcePage: "https://example.org/page",
    localFile: "q1459-orig.jpg",
    sha256: sha256(buf),
  };
  const dir = path.join(DIR, "chosen-originals");
  let seen;
  globalThis.fetch = async (u, opts) => {
    seen = opts;
    return stubResponse([buf]);
  };
  const got = await fetchOriginal(item, dir);
  assert.deepEqual(got, buf);
  assert.ok(seen.signal instanceof AbortSignal, "the fetch carries a deadline signal, so a stalled body cannot hang the build");
  assert.equal(seen.signal.aborted, false);
  assert.deepEqual(fs.readFileSync(path.join(dir, "q1459-orig.jpg")), buf, "the original lands in the directory the caller selected");
});

test("a linked photo over the size limit is refused while it is being read, not after it is buffered", async () => {
  const chunk = Buffer.alloc(10 * 1024 * 1024, 1);
  let pulled = 0;
  globalThis.fetch = async () => stubResponse([chunk, chunk, chunk, chunk], { onRead: () => pulled++ });
  const opts = { cacheDir: path.join(DIR, "links-big"), encodeDir: path.join(DIR, "cache"), fetchMissing: true };
  await assert.rejects(
    buildLinks([photoRef("https://example.org/big.jpg")], path.join(DIR, "dist-big"), opts),
    /larger than 25 MB/,
  );
  assert.ok(pulled > 0 && pulled < 4, `the read stopped at the limit (pulled ${pulled} of 4 chunks), instead of buffering all 40 MB first`);
  assert.equal(fs.existsSync(opts.cacheDir) ? fs.readdirSync(opts.cacheDir).length : 0, 0, "nothing refused is kept");
});

test("a cached linked photo whose record is missing or stale gets its record repaired", async () => {
  const png = await sharp({ create: { width: 640, height: 480, channels: 3, background: "#b60000" } }).png().toBuffer();
  globalThis.fetch = async () => stubResponse([png]);
  const links = [photoRef("https://example.org/repairable.jpg")];
  const opts = { cacheDir: path.join(DIR, "links"), encodeDir: path.join(DIR, "cache"), fetchMissing: true };
  const out = path.join(DIR, "dist");

  const first = await buildLinks(links, out, opts);
  const [item] = first.items;
  const recName = fs.readdirSync(opts.cacheDir).find((f) => f.endsWith(".json"));
  assert.ok(recName, "the first build writes the record");
  const rec = path.join(opts.cacheDir, recName);

  fs.rmSync(rec);
  assert.equal(linkPlaceholders(links, { cacheDir: opts.cacheDir })[0].width, 1600, "with no record, the placeholder dimensions are served");
  const second = await buildLinks(links, out, opts);
  assert.equal(second.fetched, 0, "the cached image is reused, not fetched again");
  const repaired = linkPlaceholders(links, { cacheDir: opts.cacheDir })[0];
  assert.deepEqual([repaired.width, repaired.height, repaired.sha256], [item.width, item.height, item.sha256], "the missing record is written again");

  const stale = JSON.parse(fs.readFileSync(rec, "utf8"));
  stale.width = 1;
  stale.height = 2;
  stale.sha256 = "0".repeat(64);
  fs.writeFileSync(rec, JSON.stringify(stale));
  await buildLinks(links, out, opts);
  const fixed = linkPlaceholders(links, { cacheDir: opts.cacheDir })[0];
  assert.deepEqual([fixed.width, fixed.height, fixed.sha256], [item.width, item.height, item.sha256], "a stale record is corrected, not kept");
});
