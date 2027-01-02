/* Site-wide search (src/render/blocks/sitesearch.mjs). The visitor's words are matched against
   the build's index of the site's public pages and its resources (/search-index.json), here in
   the browser, so nothing typed is sent anywhere. The words that carry a question's subject
   must appear in an entry's title or its words; the small words that only give a question its
   shape ("is", "how", "do I") are set aside first when a subject word remains, so a question
   typed as a question is heard as its subject. Results are ordered by where the words matched,
   a title match ahead of a match in the words (QOL proposal 2). A short word (four letters or
   fewer) must appear as a word of its own, so "rent" does not find "parent" (QOL proposal 5).
   When nothing matches, it tries words from the same root ("anxious" finds "anxiety",
   "psychologist" finds "psychology") and words that begin the same way, and then words a
   typed word is a slip away from ("counceling" finds "counseling"), and says so, as the
   resource list's search does. The words stay in the address (?q=), so a link opens the same
   results. Results render only in response to a query (UX placement audit finding 3, ruled
   16 Nov 2026): with nothing typed the page shows the search box and the count of pages the
   search covers, and no list. The Try Again button appears only when the index load has
   actually failed. */

import { t } from "./text.js";
import { deadline } from "./fetch-timeout.js";

const words = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/* "psychologist" -> "psycholog": the start a word must share with a page's word on the second try. */
const stem = (w) => w.slice(0, Math.min(w.length, Math.max(5, w.length - 3)));
/* A word's root, by the endings English words trade among themselves: "anxious" and "anxiety"
   both come to "anxi", "psychologist" and "psychology" to "psycholog", "depressed" and
   "depression" to "depress". Endings are stripped one at a time, in this order, from the word
   as the ones before it leave it. Short words keep themselves, and no ending whose loss would
   leave less than the word's own start. */
const stemOf = (w) => {
  if (w.length <= 3) return w;
  let s = w;
  for (const [end, put] of [["ies", "i"], ["iety", "i"], ["ious", "i"], ["ness", ""], ["ology", "olog"], ["ical", ""], ["ing", ""], ["edly", ""], ["ed", ""], ["ist", ""], ["ion", ""], ["ment", ""], ["ous", ""], ["ly", ""], ["y", "i"], ["es", ""], ["s", ""]]) {
    if (s.length > end.length && s.endsWith(end)) s = s.slice(0, s.length - end.length) + put;
  }
  return s;
};
/* The student's word for a subject the catalogue names differently: the typed word also
   hits when the word the catalogue uses stands as a word of its own in the field. Only
   whole words count on either side, so a synonym can never carry a short word inside a
   longer one. The resource list's search keeps the same table (src/client/resources.js). */
const SYNONYMS = { visa: ["immigration"], alcohol: ["substance"], drinking: ["substance"] };
/* Whether one typed word hits a field: a short word must stand as a word of its own in the
   field's word set; a longer one may sit inside a longer word ("counsel" in "counseling"). */
const hitsWord = (w, hay, set) => (w.length <= 4 ? set.has(w) : hay.includes(w)) || (SYNONYMS[w] || []).some((s) => set.has(s));
/* The second try: a page word from the same root, or one that begins the way the typed word
   begins. A word of three letters or fewer gets no shared-beginning try — its beginning is
   too little to go on — so "car" cannot reach "care" here either; at four letters the shared
   beginning is the word itself ("exam" finds "example"), and longer words share a shortened
   start ("psychologist" finds "psychology"). */
const looseHit = (w, page) => page.stems.has(stemOf(w)) || (w.length >= 4 && page.hayWords.some((h) => h.startsWith(stem(w))));
/* The small words that give a question its shape rather than its subject. A search runs on
   the subject words alone when at least one subject word is typed; a search made only of
   these words runs as typed, so "how" on its own is still a word someone may look for. Two
   of them are the shape of asking rather than a subject in this catalogue: "need" stands
   with "want" ("I need food" asks about food), and "now" is the shape of urgency ("help
   now" asks for help). The resource list's search sets the same words aside
   (src/client/resources.js), so the two searches hear a question alike. */
const FUNCTION_WORDS = new Set(["a", "an", "the", "and", "or", "of", "to", "in", "on", "at", "for", "with", "about", "want", "need", "now", "is", "are", "was", "were", "be", "been", "am", "do", "does", "did", "i", "me", "my", "we", "us", "you", "your", "it", "its", "this", "that", "can", "could", "will", "would", "should", "how", "what", "when", "where", "who", "why", "s"]);
const subjectWords = (q) => { const kept = q.filter((w) => !FUNCTION_WORDS.has(w)); return kept.length ? kept : q; };
/* How far apart two words stand when one is the other with letters dropped, added, changed
   or swapped with their neighbour (Damerau's distance, an adjacent swap counted once): the
   measure of a slip of the fingers. The count stops at the allowance — a length difference
   beyond it, or a row of the table already past it, settles the word as too far without
   finishing the table. */
const wordDistance = (a, b, max) => {
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > max) return max + 1;
  let prev2 = null;
  let prev = Array.from({ length: lb + 1 }, (_, j) => j);
  let cur = new Array(lb + 1);
  for (let i = 1; i <= la; i++) {
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (prev2 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev2 = prev; prev = cur; cur = new Array(lb + 1);
  }
  return prev[lb];
};
/* The third try, for a slip of the fingers: a page word the typed word nearly is. A word
   shorter than five letters gets no such try — near a short word, too many other words
   stand. The allowance grows with the word: one slip in a word of five to seven letters,
   two in a longer one. */
const fuzzyHit = (w, page) => {
  if (w.length < 5) return false;
  const max = w.length >= 8 ? 2 : 1;
  return page.hayWords.some((h) => Math.abs(h.length - w.length) <= max && wordDistance(w, h, max) <= max);
};
const ELLIPSIS = "…";

/* The 988 record's own crisis words (its aka list in the resource catalogue): when the
   visitor's words are among them, the crisis block stands above the results, as the
   resource list's safety cards are never held back. A word one slip away from a crisis
   word ("suicde" for "suicide") raises the block too: the block is guidance, and showing
   it to a near-miss spelling costs nothing beside missing the person who typed it. */
const CRISIS_WORDS = new Set(["suicide", "suicidal", "988"]);
const CRISIS_PHRASES = ["kill myself", "hurt myself", "self harm"];
const isCrisis = (q) => q.some((w) => CRISIS_WORDS.has(w) || (w.length >= 5 && (wordDistance(w, "suicide", 1) <= 1 || wordDistance(w, "suicidal", 1) <= 1))) || CRISIS_PHRASES.some((p) => q.join(" ").includes(p));

/* A short piece of a page's words around the first typed word, so a result shows why it
   matched. */
function excerpt(text, q) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (!clean) return "";
  let at = 0;
  if (q.length) {
    const low = clean.toLowerCase();
    const hits = q.map((w) => low.indexOf(w)).filter((i) => i >= 0);
    if (hits.length) at = Math.max(0, Math.min(...hits) - 60);
  }
  const tail = clean.slice(at);
  let out = tail.slice(0, 180);
  if (tail.length > 180) {
    const cut = out.lastIndexOf(" ");
    if (cut > 40) out = out.slice(0, cut);
    out += ELLIPSIS;
  }
  if (at > 0) {
    const cut = out.indexOf(" ");
    if (cut >= 0 && cut < 40) out = out.slice(cut + 1);
    out = ELLIPSIS + out;
  }
  return out;
}

for (const box of document.querySelectorAll("[data-search]")) {
  const tools = box.querySelector("[data-srch-tools]");
  const input = box.querySelector("[data-srch-q]");
  const clear = box.querySelector("[data-srch-clear]");
  const reset = box.querySelector("[data-srch-reset]");
  const retry = box.querySelector("[data-srch-retry]");
  const again = box.querySelector("[data-srch-again]");
  const count = box.querySelector("[data-srch-count]");
  const relaxed = box.querySelector("[data-srch-relaxed]");
  const none = box.querySelector("[data-srch-none]");
  const crisisEl = box.querySelector("[data-srch-crisis]");
  const closestWrap = box.querySelector("[data-srch-closest-wrap]");
  const closestList = box.querySelector("[data-srch-closest]");
  const resourcesLink = box.querySelector("[data-srch-resources]");
  const list = box.querySelector("[data-srch-list]");
  if (!tools || !input || !list || !count) continue;

  /* The index, once it has arrived: each page with the words it is matched by. */
  let pages = null;
  /* A load has failed and no retry has started since: the failure line stands
     until one does, rather than any keystroke swapping it for a loading line
     while nothing is loading (Q-1403). */
  let failed = false;

  /* Where the words matched decides the order: a word standing as its own word in the title
     first, then a word of its own in the page's headings, then a word inside a title word,
     then a word of its own in the text, then a word inside a text word. Equal scores keep
     the index's order, so the order is steady. */
  /* A word no field carries can still have nearly been carried: in the tries that forgive
     a slip, a result is weighed by where the near word stands — the title ahead of the
     page's words — so the page the slip was aimed at leads the pages it merely grazes. A
     word a field does carry is weighed by the fields alone; the near word adds nothing. */
  const nearTier = (w, p) => {
    if (w.length < 5) return 0;
    const max = w.length >= 8 ? 2 : 1;
    const near = (list) => list.some((h) => Math.abs(h.length - w.length) <= max && wordDistance(w, h, max) <= max);
    return near(p.titleWords) ? 2 : near(p.hayWords) ? 1 : 0;
  };
  /* A title word from the same root as the typed word ("groups" for "group") counts as the
     word itself in the title: the singular a student types and the plural a title carries
     are the one subject. The root is the matcher's own (stemOf), whose endings never merge
     two different subjects — "counsel" and "counselor" keep different roots, and "rent"
     and "parent" never meet. */
  const score = (p, q) => {
    let n = q.reduce((sum, w) => {
      const tier = p.titleSet.has(w) || p.titleStems.has(stemOf(w)) ? 8 : p.headsSet.has(w) ? 6 : w.length > 4 && p.titleHay.includes(w) ? 4 : p.textSet.has(w) ? 2 : w.length > 4 && p.textHay.includes(w) ? 1 : 0;
      return sum + (tier || nearTier(w, p));
    }, 0);
    /* The exact phrase typed, together and in order, outranks the same words scattered
       (WF89-62): most in the title, then in the text. */
    if (q.length > 1) {
      const phrase = q.join(" ");
      if (p.titleHay.includes(phrase)) n += 16;
      else if (p.textHay.includes(phrase)) n += 6;
    }
    return n;
  };
  /* Equal scores settle by what a result is: a page first, then a resource, then a
     question — the page a subject is about stands ahead of a question that mentions it
     when neither outscores the other. The index's order settles what is left. */
  const kindRank = (p) => (p.kind === "resource" ? 1 : p.kind === "question" ? 2 : 0);
  /* The no-matches block's suggestions: the pages that come closest — a page scores for
     each typed word it carries whole, and half as much for a word that begins the same
     way (the second try's rule). Index order breaks ties; at most three are offered. */
  const closest = (q) => {
    const scored = [];
    for (const p of pages) {
      let score = 0;
      for (const w of q) {
        if (p.hayWords.includes(w)) score += 2;
        else { const s = stem(w); if (p.hayWords.some((h) => h.startsWith(s))) score += 1; }
      }
      if (score) scored.push({ p, score });
    }
    return scored.sort((a, z) => z.score - a.score).slice(0, 3).map((x) => x.p);
  };

  const apply = () => {
    const typed = words(input.value).split(" ").filter(Boolean);
    /* The search runs on the subject words; the crisis block reads the words as typed,
       so a question's shape never hides a crisis word inside it. */
    const q = subjectWords(typed);
    if (clear) clear.hidden = !input.value;
    if (crisisEl) crisisEl.hidden = !isCrisis(typed);
    /* The address carries the typed words before the index guard (Q-3305):
       typing while the index loads, or after it failed, still reaches the
       ?q= address, so a copied or reloaded address keeps the query. */
    const url = new URL(location.href);
    if (input.value.trim()) url.searchParams.set("q", input.value.trim()); else url.searchParams.delete("q");
    if (url.href !== location.href) history.replaceState(history.state, "", url);
    if (!pages) { count.textContent = t(failed ? "search.failed" : "search.loading"); return; }
    if (!q.length) {
      list.replaceChildren();
      list.hidden = true;
      if (none) none.hidden = true;
      if (relaxed) relaxed.hidden = true;
      count.textContent = pages.length === 1 ? t("search.count.one") : t("search.count.all", { n: pages.length });
      return;
    }
    let shown = pages.filter((p) => q.every((w) => hitsWord(w, p.hay, p.haySet)));
    let loose = false;
    if (q.length && !shown.length) {
      shown = pages.filter((p) => q.every((w) => looseHit(w, p)));
      loose = shown.length > 0;
    }
    /* The third try lets each word land by any of the three tries, so one slipped word
       in a longer search ("peer suport groups") no longer empties the results. */
    if (q.length && !shown.length) {
      shown = pages.filter((p) => q.every((w) => hitsWord(w, p.hay, p.haySet) || looseHit(w, p) || fuzzyHit(w, p)));
      loose = shown.length > 0;
    }
    if (q.length) shown = shown.map((p, i) => [p, i]).sort((a, z) => score(z[0], q) - score(a[0], q) || kindRank(a[0]) - kindRank(z[0]) || a[1] - z[1]).map(([p]) => p);
    list.replaceChildren(...shown.map((p) => {
      const li = document.createElement("li");
      li.className = "srch-card";
      const h = document.createElement("h3");
      h.textContent = p.title;
      li.append(h);
      /* A result says what it is (WF89-61): a resource or a question is labelled, so the
         visitor knows where a press lands before pressing. */
      if (p.kind && p.kind !== "page") {
        const kind = document.createElement("p");
        kind.className = "srch-kind";
        kind.textContent = t(`search.kind.${p.kind}`);
        if (kind.textContent) li.append(kind);
      }
      const ex = excerpt(p.text, q);
      if (ex) {
        const par = document.createElement("p");
        par.className = "srch-excerpt";
        par.textContent = ex;
        li.append(par);
      }
      const a = document.createElement("a");
      a.className = "go";
      a.href = p.path;
      const label = document.createElement("span");
      label.className = "go-label";
      label.textContent = t("search.visit");
      const ic = document.createElement("span");
      ic.className = "go-ic";
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("class", "ic");
      svg.setAttribute("data-i", "arrow");
      svg.setAttribute("viewBox", "0 0 24 24");
      svg.setAttribute("aria-hidden", "true");
      svg.setAttribute("focusable", "false");
      const p1 = document.createElementNS("http://www.w3.org/2000/svg", "path");
      p1.setAttribute("d", "M4.5 12h14");
      const p2 = document.createElementNS("http://www.w3.org/2000/svg", "path");
      p2.setAttribute("d", "m13 6 6 6-6 6");
      svg.append(p1, p2);
      ic.append(svg);
      a.append(label, ic);
      li.append(a);
      return li;
    }));
    list.hidden = !shown.length;
    if (none) none.hidden = shown.length > 0;
    if (!shown.length && q.length) {
      if (closestWrap && closestList) {
        const near = closest(q);
        closestList.replaceChildren(...near.map((p) => {
          const li = document.createElement("li");
          const a = document.createElement("a");
          a.href = p.path;
          a.textContent = p.title;
          li.append(a);
          return li;
        }));
        closestWrap.hidden = !near.length;
      }
      if (resourcesLink) resourcesLink.href = `/resources/?q=${encodeURIComponent(input.value.trim())}`;
    }
    if (relaxed) relaxed.hidden = !loose;
    count.textContent = shown.length === pages.length
      ? (pages.length === 1 ? t("search.count.one") : t("search.count.all", { n: pages.length }))
      : t("search.count.some", { shown: shown.length, total: pages.length });
  };

  /* One index entry, indexed for matching. A slim-tier entry carries no body words:
     its matchable words are its title and headings alone, so a slim answer can only
     name pages whose title or headings carry the words. The full tier's hay is the
     slim hay plus the body text — a superset, never a different set — so a page the
     slim tier matched still matches when the full tier answers the query again:
     results may grow or settle into their full order, never shrink. */
  const indexEntry = (p, slim) => {
    const titleHay = words(p.title);
    const headsHay = words(p.heads || "");
    const textHay = slim ? "" : words(p.text || "");
    const hay = slim ? words(`${p.title} ${p.heads || ""}`) : words(`${p.title} ${p.heads || ""} ${p.text || ""}`);
    const hayWords = hay.split(" ").filter(Boolean);
    return {
      ...p, text: slim ? "" : p.text || "", hay, hayWords, haySet: new Set(hayWords),
      titleHay, titleSet: new Set(titleHay.split(" ").filter(Boolean)),
      titleWords: titleHay.split(" ").filter(Boolean),
      titleStems: new Set(titleHay.split(" ").filter(Boolean).map(stemOf)),
      headsHay, headsSet: new Set(headsHay.split(" ").filter(Boolean)),
      textHay, textSet: new Set(textHay.split(" ").filter(Boolean)),
      stems: new Set(hayWords.map(stemOf)),
    };
  };
  const usable = (got) => (got?.pages || []).filter((p) => p && p.path && p.title);
  /* Each read carries the shared deadline (fetch-timeout.js), as the one read did:
     a hang becomes the failure line below, with Try Again, instead of the loading
     line standing over nothing. */
  const fetchIndex = async (url) => {
    const limit = deadline();
    try {
      const r = await fetch(url, { headers: { accept: "application/json" }, signal: limit.signal });
      if (!r.ok) throw new Error(String(r.status));
      return await r.json();
    } finally { limit.clear(); }
  };
  /* Two tiers, in order: the slim index (titles, headings, addresses) renders the
     first results as soon as it lands; the full index then replaces it and the same
     query is answered again over the whole text, so results may grow or settle into
     their full order at that moment — never the reverse. A slim read that fails costs
     nothing: the full read is the answer, as it was before the tiers. A full read
     that fails with the slim tier standing leaves the slim results standing; with
     nothing standing, the failure line and Try Again are what a visitor gets. */
  const load = async () => {
    failed = false;
    if (again) again.hidden = true;
    count.textContent = t("search.loading");
    try {
      const slim = usable(await fetchIndex("/search-index-slim.json"));
      if (slim.length) { pages = slim.map((p) => indexEntry(p, true)); apply(); }
    } catch { /* the slim tier is a head start, never the only road */ }
    try {
      const full = usable(await fetchIndex("/search-index.json"));
      /* A parseable full answer with no usable pages is not an answer: the slim
         results standing must not be discarded for it. */
      if (full.length || !pages) pages = full.map((p) => indexEntry(p, false));
      apply();
    } catch {
      if (pages) { apply(); return; }
      pages = null;
      failed = true;
      list.replaceChildren();
      list.hidden = true;
      if (none) none.hidden = true;
      if (relaxed) relaxed.hidden = true;
      count.textContent = t("search.failed");
      if (again) again.hidden = false;
    }
  };

  input.addEventListener("input", apply);
  clear?.addEventListener("click", () => { input.value = ""; apply(); input.focus(); });
  reset?.addEventListener("click", () => { input.value = ""; apply(); input.focus(); });
  retry?.addEventListener("click", load);

  input.value = new URLSearchParams(location.search).get("q") || "";
  tools.hidden = false;
  /* The query's standing state is applied at once, before the index is asked for:
     a crisis query shows the crisis guidance immediately, without waiting for —
     or depending on — the index load (Q-1403). */
  apply();
  /* The Search page's one job is the search: with no results being shown for a shared
     query, its box takes focus on arrival so the visitor can type at once (WF89-64).
     A search box embedded on another page (the 404 page's, say) never takes focus on
     arrival: loading a page moves nothing, and the focus scroll would leave that
     page's own links half under the sticky header. */
  if (!input.value && document.body.dataset.page === "pg-search") input.focus();
  load();
}
