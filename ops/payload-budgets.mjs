/* Shipped-payload byte budgets (INF-08): what the build sends a visitor, held to
 * the ceilings in ops/payload-budgets.json.
 *
 * The estate already budgets how long its checks may take (test/time-budgets.json)
 * and how often a caller may wake the database, but nothing budgeted the bytes of
 * the shipped site itself: a page, the one render-blocking stylesheet or a data
 * file could grow release over release and no gate would say so. This reads the
 * built tree in dist/ — the same tree the publication gate examines — classifies
 * every page by type, and reports any page type, asset total or data file over
 * its ceiling, and any payload the register does not name. The register carries
 * each entry's measured size and the reason its ceiling stands where it does;
 * a ceiling moves only in its own commit with that reason updated.
 *
 * Coverage, stated plainly (INF-08 adversarial review): page HTML by type, CSS
 * and JS totals, vendor totals, both search indexes, and the Resources data
 * files as one group (slim index plus its per-group chunks — the catalogue's
 * bytes live in the chunks, so budgeting the index file alone would budget an
 * emptying shell). Media (/media/**) is scoped OUT, in the register's
 * scopedOut list with its reason: photo-variant bytes grow with how many
 * photos editors publish, not with code or data payload, and each variant's
 * size is bounded by the build's image widths. The courses and events data
 * chunks are likewise named in scopedOut until they are budgeted by name.
 */

import fs from "node:fs";
import path from "node:path";
import url from "node:url";

const HERE = path.dirname(url.fileURLToPath(import.meta.url));

function walk(dir, base, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, base, out);
    else out.push(path.relative(base, p).split(path.sep).join("/"));
  }
  return out;
}

/* The page types the register budgets. A page matching none of these and not
 * named as a special page falls into "page" — a new kind of page therefore
 * lands under the ordinary ceiling until somebody budgets it by name. */
function pageType(rel) {
  if (rel === "index.html") return "html-home";
  if (rel === "404.html") return "html-404";
  if (rel === "search/index.html") return "html-search";
  if (rel === "resources/index.html") return "html-resources";
  if (rel.startsWith("join/")) return "html-join";
  if (rel.startsWith("forms/")) return "html-form";
  return "html-page";
}

export function payloadBudgetProblems(dist, registerPath = path.join(HERE, "payload-budgets.json")) {
  const register = JSON.parse(fs.readFileSync(registerPath, "utf8"));
  const entries = new Map(register.entries.map((e) => [e.id, e]));
  const problems = [];
  const seen = new Set();
  const size = (rel) => fs.statSync(path.join(dist, rel)).size;
  const hold = (id, bytes, what) => {
    const e = entries.get(id);
    if (!e) { problems.push(`${what}: no payload budget entry '${id}' — add it to ops/payload-budgets.json with its measured size and reason`); return; }
    seen.add(id);
    if (bytes > e.ceiling) problems.push(`${what}: ${bytes} B is over the ${id} ceiling of ${e.ceiling} B (ops/payload-budgets.json — a ceiling moves only in its own commit, with the reason updated)`);
  };

  const files = walk(dist, dist);
  const html = files.filter((f) => f.endsWith(".html"));
  const byType = new Map();
  for (const rel of html) {
    const special = `html-special-${rel.replace(/\/index\.html$/, "")}`;
    const id = entries.has(special) ? special : pageType(rel);
    const b = size(rel);
    if (!byType.has(id) || b > byType.get(id).bytes) byType.set(id, { bytes: b, rel });
  }
  for (const [id, v] of byType) hold(id, v.bytes, `largest ${id} page (${v.rel})`);

  const sum = (pred) => files.filter(pred).reduce((a, f) => a + size(f), 0);
  hold("css-total", sum((f) => f.startsWith("assets/css/") && f.endsWith(".css")), "all shipped CSS");
  hold("js-total", sum((f) => f.startsWith("assets/js/")), "all shipped JavaScript");
  hold("vendor-total", sum((f) => f.startsWith("assets/vendor/")), "all shipped vendor files");
  if (files.includes("search-index.json")) hold("data-search-index", size("search-index.json"), "search-index.json");
  /* The slim search index lands with PUB-03 at assembly; until then this entry
     is dormant (its absence is guarded by the P-2 suites, which build it), and
     from assembly on its bytes are held like the full index's. */
  if (files.includes("search-index-slim.json")) hold("data-search-index-slim", size("search-index-slim.json"), "search-index-slim.json");
  else seen.add("data-search-index-slim");
  /* The Resources catalogue as one group: the slim index file plus every
     per-group chunk under resources/resources-data/. Budgeting the index file
     alone (the old data-resources-data entry) passes trivially once the cards
     move into chunks, so the group is the budgeted unit. */
  if (files.includes("resources/resources-data.json")) {
    hold("data-resources-total",
      size("resources/resources-data.json") + sum((f) => f.startsWith("resources/resources-data/")),
      "resources data files (index plus group chunks)");
  }

  for (const id of entries.keys()) if (!seen.has(id)) problems.push(`payload budget entry '${id}' matched nothing in the built tree — the page or file it budgets is gone, or this check no longer reads it`);
  return problems;
}
