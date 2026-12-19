/* Q-1491 (PR #15 T15-M1, T15-1 + Deep Scan DS-06): the analytics forwarder must not let a
   query string or fragment reach Google through page_location or page_referrer, and
   docs/ANALYTICS.md must describe the forwarder's controls accurately — its dictionary
   governs the forwarder's own sends only, and Enhanced measurement is a GA-side
   collection the forwarder does not control. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { urlWithoutQuery } from "../src/client/analytics.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = fs.readFileSync(path.join(ROOT, "src/client/analytics.js"), "utf8");
const doc = fs.readFileSync(path.join(ROOT, "docs/ANALYTICS.md"), "utf8");

test("urlWithoutQuery keeps origin and path and drops query string and fragment", () => {
  assert.equal(
    urlWithoutQuery("https://badgersupports.org/search/?q=anxiety+help#results"),
    "https://badgersupports.org/search/",
  );
  assert.equal(
    urlWithoutQuery("https://badgersupports.org/resources/?filter=token-abc"),
    "https://badgersupports.org/resources/",
  );
  assert.equal(urlWithoutQuery("https://example.org/a/b"), "https://example.org/a/b");
});

test("urlWithoutQuery returns an empty string when there is no usable address", () => {
  assert.equal(urlWithoutQuery(""), "");
  assert.equal(urlWithoutQuery(undefined), "");
  assert.equal(urlWithoutQuery("not a url"), "");
});

test("the forwarder sets a stripped page_location and page_referrer on the config and the page_view", () => {
  assert.match(source, /gtag\("config", config\.id, \{[^}]*page_location/);
  assert.match(source, /gtag\("config", config\.id, \{[^}]*page_referrer/);
  assert.match(source, /gtag\("event", "page_view", \{[^}]*page_location/);
  assert.match(source, /gtag\("event", "page_view", \{[^}]*page_referrer/);
  assert.match(source, /page_location:\s*urlWithoutQuery\(location\.href\)/);
  assert.match(source, /page_referrer:\s*urlWithoutQuery\(document\.referrer\)/);
});

test("ANALYTICS.md no longer claims page_path alone keeps every token off Google-bound data", () => {
  assert.doesNotMatch(doc, /URL tokens and filters never leave the page/);
  assert.match(doc, /page_location/);
  assert.match(doc, /page_referrer/);
});

test("ANALYTICS.md scopes the event dictionary to the forwarder and names Enhanced measurement as outside it", () => {
  assert.doesNotMatch(doc, /Every event the site may send/);
  assert.match(doc, /Every event the forwarder may send/);
  const dictionary = doc.slice(doc.indexOf("## The event dictionary"), doc.indexOf("### Durable success"));
  assert.match(dictionary, /Enhanced measurement/);
});
