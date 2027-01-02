/* Adversarial search regression (the Public search pass): the two client
   matchers, taken from the shipped sources themselves, run over the build's own index
   and the build's own resource cards. The queries are a student's — questions typed as
   questions, abbreviations, one-letter slips — not the site's vocabulary, because the
   failures this file pins were all of that shape: "psg", "counceling" and "I need food"
   returned nothing or the wrong page, and "free counseling" answered the site search
   with no counseling service at all. The matchers are extracted from src/client/*.js
   rather than copied, so the file under test is the file that ships; if their shape
   changes, the extraction fails loudly here instead of the pin quietly going stale. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build, loadContent, searchIndex, ROOT } from "../ops/build.mjs";

const TODAY = "2026-10-20";
const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");

/* ---------- the shipped matchers, extracted ---------- */
const balanced = (src, from, open, close) => {
  let depth = 0;
  for (let i = from; i < src.length; i++) {
    if (src[i] === open) depth++;
    else if (src[i] === close) { depth--; if (!depth) return i; }
  }
  throw new Error("unbalanced from " + from);
};
const headPart = (src) => src.slice(0, src.indexOf("for (const box of")).replace(/^import[^;]+;/gm, "");
const grab = (src, marker, open, close) => {
  const at = src.indexOf(marker);
  assert.ok(at >= 0, `extraction: ${marker} not found`);
  const start = src.indexOf(open, at);
  return src.slice(at, balanced(src, start, open, close) + 1);
};
const grabExpr = (src, marker) => {
  const at = src.indexOf(marker);
  assert.ok(at >= 0, `extraction: ${marker} not found`);
  let i = src.indexOf("=>", at) + 2, depth = 0;
  for (; i < src.length; i++) {
    const c = src[i];
    if (c === "(" || c === "{" || c === "[") depth++;
    else if (c === ")" || c === "}" || c === "]") depth--;
    else if (c === ";" && depth === 0) return src.slice(at, i);
  }
  throw new Error("unterminated " + marker);
};

const searchSrc = read("../src/client/search.js");
const S = new Function(`${headPart(searchSrc)}; return { words, stem, stemOf, hitsWord, looseHit, isCrisis, wordDistance, subjectWords, fuzzyHit };`)();
const sNear = new Function("wordDistance", "return " + grabExpr(searchSrc, "const nearTier = ").replace(/^const nearTier = /, ""))(S.wordDistance);
const sScore = new Function("nearTier", "stemOf", "return " + grabExpr(searchSrc, "const score = ").replace(/^const score = /, ""))(sNear, S.stemOf);
const kindRank = (p) => (p.kind === "resource" ? 1 : p.kind === "question" ? 2 : 0);

const resSrc = read("../src/client/resources.js");
const R = new Function(`${headPart(resSrc)}; return { words, stemOf, hitsWord, looseHit, subjectWords, fuzzyHit, wordDistance };`)();
const rNear = new Function("wordDistance", "return " + grabExpr(resSrc, "const nearTier = ").replace(/^const nearTier = /, ""))(R.wordDistance);
const WEIGH = new Function("return " + grab(resSrc, "const WEIGH = ", "[", "]").replace(/^const WEIGH = /, ""))();
const rScore = new Function("WEIGH", "nearTier", "stemOf", "return " + grabExpr(resSrc, "const scoreOf = ").replace(/^const scoreOf = /, ""))(WEIGH, rNear, R.stemOf);

/* ---------- the build's index and cards ---------- */
const OUT = path.join(ROOT, "local", "test-search-adversarial");
let pages = [], items = [];
const fixture = JSON.parse(read("../content/fixtures/resources.json"));
const byName = new Map(fixture.resources.map((r) => [r.name, r]));
const byId = new Map(fixture.resources.map((r) => [r.id, r]));

const decode = (s) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&rsquo;/g, "’").replace(/&nbsp;/g, " ");
const ownText = (html) => {
  let s = String(html || "");
  s = s.replace(/<b\b[^>]*>[\s\S]*?<\/b>/gi, "");
  s = s.replace(/<span\b[^>]*class="[^"]*res-lead[^"]*"[^>]*>[\s\S]*?<\/span>/gi, "");
  return decode(s.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
};
const fragDeep = (card, tag, cls) => {
  const open = new RegExp(`<${tag}[^>]*class="[^"]*${cls}[^"]*"[^>]*>`).exec(card);
  if (!open) return "";
  let depth = 1, i = open.index + open[0].length;
  const re = new RegExp(`</?${tag}\\b[^>]*>`, "g");
  re.lastIndex = i;
  let m;
  while ((m = re.exec(card))) {
    if (m[0].startsWith("</")) { depth--; if (!depth) return card.slice(i, m.index); }
    else if (!m[0].endsWith("/>")) depth++;
  }
  return card.slice(i);
};
const attr = (tag, name) => (tag.match(new RegExp(`${name}="([^"]*)"`)) || [])[1] || "";

test.before(async () => {
  await build({ out: OUT, serverDir: path.join(OUT, "_server"), media: false, today: TODAY });
  const indexFile = JSON.parse(fs.readFileSync(path.join(OUT, "search-index.json"), "utf8"));
  pages = (indexFile.pages || []).filter((p) => p && p.path && p.title).map((p) => {
    const titleHay = S.words(p.title);
    const headsHay = S.words(p.heads || "");
    const textHay = S.words(p.text || "");
    const hay = S.words(`${p.title} ${p.text || ""}`);
    const hayWords = hay.split(" ").filter(Boolean);
    const titleWords = titleHay.split(" ").filter(Boolean);
    return {
      ...p, hay, hayWords, haySet: new Set(hayWords),
      titleHay, titleSet: new Set(titleWords), titleWords,
      titleStems: new Set(titleWords.map(S.stemOf)),
      headsHay, headsSet: new Set(headsHay.split(" ").filter(Boolean)),
      textHay, textSet: new Set(textHay.split(" ").filter(Boolean)),
      stems: new Set(hayWords.map(S.stemOf)),
    };
  });
  const resPageHtml = fs.readFileSync(path.join(OUT, "resources", "index.html"), "utf8");
  const labelOf = new Map();
  for (const m of resPageHtml.matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/g)) {
    const cat = attr(m[0], "data-category");
    if (cat) labelOf.set(cat, ownText(m[0]));
  }
  /* PUB-04: the catalogue rides in per-group chunks beside a slim index; the items
     are every card the chunks carry, in the index's order, each once. */
  const resIndex = JSON.parse(fs.readFileSync(path.join(OUT, "resources", "resources-data.json"), "utf8"));
  const byId = new Map();
  for (const g of resIndex.groups) for (const c of JSON.parse(fs.readFileSync(path.join(OUT, "resources", g.file), "utf8")).cards) { const id = attr(c.slice(0, c.indexOf(">") + 1), "data-res"); if (id && !byId.has(id)) byId.set(id, c); }
  items = resIndex.entries.map((e) => byId.get(e.id)).map((card) => {
    const openTag = card.slice(0, card.indexOf(">") + 1);
    const id = attr(openTag, "data-res");
    const cats = attr(openTag, "data-cats").split(" ").filter(Boolean);
    const field = (s) => { const hay = R.words(s); return { hay, set: new Set(hay.split(" ").filter(Boolean)) }; };
    const name = ownText((card.match(/<h3>([\s\S]*?)<\/h3>/) || [])[1] || "");
    const what = ownText(fragDeep(card, "p", "res-what"));
    const fit = ownText(fragDeep(card, "p", "res-fit"));
    const tags = ownText(fragDeep(card, "p", "res-tags"));
    const body = ownText(fragDeep(card, "div", "res-more-body"));
    const aka = attr(openTag, "data-aka");
    const fields = { name: field(name), aka: field(aka), cats: field(cats.map((c) => labelOf.get(c) || "").join(" ")), main: field([what, fit, tags].join(" ")), body: field(body) };
    const hay = R.words([name, what, fit, tags, body].join(" ") + " " + aka + " " + cats.map((c) => labelOf.get(c) || "").join(" "));
    const hayWords = hay.split(" ").filter(Boolean);
    return { id, name, hay, hayWords, haySet: new Set(hayWords), stems: new Set(hayWords.map(R.stemOf)), fields };
  });
  assert.ok(pages.length >= 100 && items.length >= 40, "the build's index and cards stand behind the pins");
});

/* The shipped pipelines, as apply() and applyList() run them. */
const runSite = (raw) => {
  const typed = S.words(raw).split(" ").filter(Boolean);
  const q = S.subjectWords(typed);
  let shown = pages.filter((p) => q.every((w) => S.hitsWord(w, p.hay, p.haySet)));
  if (q.length && !shown.length) shown = pages.filter((p) => q.every((w) => S.looseHit(w, p)));
  if (q.length && !shown.length) shown = pages.filter((p) => q.every((w) => S.hitsWord(w, p.hay, p.haySet) || S.looseHit(w, p) || S.fuzzyHit(w, p)));
  return { crisis: S.isCrisis(typed), ranked: shown.map((p, i) => [p, i]).sort((a, z) => sScore(z[0], q) - sScore(a[0], q) || kindRank(a[0]) - kindRank(z[0]) || a[1] - z[1]).map(([p]) => p) };
};
const runRes = (raw) => {
  const q = R.subjectWords(R.words(raw).split(" ").filter(Boolean));
  let shown = items.filter((it) => q.every((w) => R.hitsWord(w, it.hay, it.haySet)));
  if (q.length && !shown.length) shown = items.filter((it) => q.every((w) => R.looseHit(w, it)));
  if (q.length && !shown.length) shown = items.filter((it) => q.every((w) => R.hitsWord(w, it.hay, it.haySet) || R.looseHit(w, it) || R.fuzzyHit(w, it)));
  return shown.slice().sort((a, z) => rScore(z, q) - rScore(a, q));
};

const COUNSELING = new Set(["Counseling Psychology Training Clinic", "Couple/Partner Counseling", "Mental Health Services", "Drop-in Support at Let’s Talk", "Uwill", "Journey Mental Health Center", "Psychology Research and Training Clinic", "Off-Campus Mental Health Care", "Psychiatric Services", "Psychiatric Services, S.C.", "Psychology Today"]);
const ownWords = (r) => [r.name, r.summary, r.bestFor, r.aka, r.nextStep, r.limitations, r.eligibility, r.hours, r.location?.where].filter(Boolean).join(" ").toLowerCase();
const freeOnItsOwnWords = (r) => r.cost?.code === "free" || r.cost?.code === "free_or_covered" || /\bfree\b/.test(ownWords(r));

test("the groups' abbreviation is never answered with the wrong page", () => {
  /* Whether "psg" should be heard as the groups' name is a decision still to be taken;
     until it is, the search must not answer the abbreviation with an unrelated page —
     an honest empty result, or the groups page itself, are the only allowed answers. */
  const { ranked } = runSite("psg");
  assert.ok(ranked.length === 0 || ranked[0]?.path === "/join/peer-support-groups/", "\"psg\" answers honestly or not at all");
});

test("a question typed as a question is heard as its subject", () => {
  const top = runSite("How do I volunteer?").ranked.slice(0, 3);
  assert.ok(top.some((p) => p.path === "/join/get-involved/" || p.path === "/forms/volunteer-application/"), "volunteering's destinations lead");
  const food = runSite("I need food").ranked.slice(0, 3);
  assert.ok(food.some((p) => p.kind === "resource" && /Food Pantry|Free Food Alert|FoodShare/.test(p.title)), "\"I need food\" reaches food, not the lending programme");
  const foodAll = runSite("I need food").ranked;
  assert.ok(foodAll.some((p) => p.title === "The Open Seat"), "\"I need food\" reaches The Open Seat, the catalogue's own pantry");
  assert.ok(!(foodAll.length === 1 && foodAll[0].path === "/join/peer-support-groups/"), "\"I need food\" is never answered with the groups page alone");
});

test("one slip in a word no longer empties the results, and the aim leads", () => {
  assert.equal(runSite("peer suport groups").ranked[0]?.path, "/join/peer-support-groups/");
  const c = runSite("counceling").ranked.slice(0, 3);
  assert.ok(c.some((p) => COUNSELING.has(p.title)), "\"counceling\" reaches a counseling service");
  const g = runSite("support group").ranked;
  assert.equal(g[0]?.path, "/join/peer-support-groups/", "the singular typed reaches the page titled in the plural, first");
});

test("a slip of a crisis word still raises the crisis block", () => {
  assert.equal(runSite("suicde").crisis, true);
  assert.equal(runSite("suicide").crisis, true);
  assert.ok(runSite("suicde").ranked.slice(0, 3).some((p) => p.title === "988 Suicide & Crisis Lifeline"), "the lifeline leads the slip's results");
});

test("the site search answers \"free counseling\" with free counseling (the fence: on the record's own words)", () => {
  const { ranked } = runSite("free counseling");
  assert.ok(COUNSELING.has(ranked[0]?.title), `a counseling service leads (got ${ranked[0]?.title})`);
  for (const p of ranked) {
    if (p.kind !== "resource") continue;
    const rec = byName.get(p.title);
    assert.ok(rec && freeOnItsOwnWords(rec), `${p.title}: a resource answers "free" only on its own cost or its own words`);
  }
});

test("the index words a resource with the facts its card prints", () => {
  const content = loadContent({ edits: {} });
  const index = searchIndex(content, { today: TODAY });
  const entry = (name) => index.find((p) => p.kind === "resource" && p.title === name);
  const freeOne = fixture.resources.find((r) => r.cost?.code === "free" && entry(r.name));
  assert.ok(/\bfree\b/i.test(entry(freeOne.name).text), "a free resource's entry carries its cost word");
  const notFree = fixture.resources.find((r) => r.cost && !["free", "free_or_covered"].includes(r.cost.code) && entry(r.name) && !/\bfree\b/.test(ownWords(r)));
  if (notFree) assert.ok(!/\bfree\b/i.test(entry(notFree.name).text), `${notFree.name}: no free word is invented for a record that does not state one`);
});

test("the whole-word pins hold: rent never rides parent, car never reaches care", () => {
  for (const p of runSite("rent").ranked) assert.ok(p.haySet.has("rent"), `${p.title}: "rent" matched as a word of its own`);
  for (const p of runSite("car").ranked) assert.ok(p.haySet.has("car"), `${p.title}: "car" matched as a word of its own`);
  for (const it of runRes("rent")) assert.ok(it.haySet.has("rent"), `${it.name}: "rent" matched as a word of its own`);
});

test("the resource list hears the same questions", () => {
  assert.ok(runRes("I need food").slice(0, 3).some((it) => /Food Pantry|Free Food Alert|FoodShare/.test(it.name)), "\"I need food\" reaches food cards");
  assert.ok(runRes("I need food").some((it) => it.name === "The Open Seat"), "\"I need food\" reaches The Open Seat card");
  assert.ok(runRes("counsling").slice(0, 3).some((it) => COUNSELING.has(it.name)), "\"counsling\" reaches a counseling card");
  assert.ok(runRes("visa").slice(0, 3).some((it) => it.name === "International Student Services"), "\"visa\" reaches immigration advising, the catalogue's own word");
  assert.ok(runRes("alcohol").slice(0, 3).some((it) => it.name === "Badger Recovery"), "\"alcohol\" reaches substance-use recovery");
  assert.equal(runRes("support group")[0]?.name, "NAMI Dane County Support Groups");
  assert.equal(runRes("psg").length, 0, "no card is the programme, so the list invents no answer for its abbreviation");
});

test("the resource list's free fence: a card answers \"free\" only on its own words", () => {
  for (const it of runRes("free")) {
    const rec = byId.get(it.id);
    assert.ok(rec && freeOnItsOwnWords(rec), `${it.name}: answers "free" only on its own cost or its own words`);
  }
  for (const it of runRes("free counseling")) {
    const rec = byId.get(it.id);
    assert.ok(rec && freeOnItsOwnWords(rec), `${it.name}: answers "free counseling" only on its own cost or its own words`);
  }
});
