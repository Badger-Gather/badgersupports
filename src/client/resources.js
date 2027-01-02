/* The resource list's topics, search and Additional Details (src/render/blocks/resources.mjs).
   The search is Connect's Find a Resource search: every subject word typed must appear on
   the card — the small words that only give a question its shape are set aside first when a
   subject word remains — and the matches are ordered by where the words matched — the card's
   name first, then the words it is also known by, its topics, what it is, and its details
   (QOL proposal 2). A short word must appear as a word of its own (QOL proposal 5). When
   nothing matches, it tries words from the same root ("anxious" finds "anxiety") and words
   that begin the same way ("psychologist" finds "psychology"), and then words a typed word
   is a slip away from ("counceling" finds "counseling"), and says so. The topic, the search
   and the filters stay in the address (?topic=, ?q=, ?cost=, ?where=,
   ?how=), so a link opens the same list; an old address word for a topic (?topic=health) opens that
   topic, and an unknown one shows everything. Within a filter group any pressed option matches; across
   groups every group must. What is in use shows as chips that each remove themselves, beside Clear All.
   The filters fold behind Filters at every width; it counts the ones pressed, and they stay folded when an address
   presses some: the chips already show them. The chips are one row that slides, so the row is one height however many
   are in use; the page's inline script reserves it for an address that carries a filter, so the list does not move.

   The page arrives with the first set of cards — the set the reveal below shows first. The catalogue
   is fetched in chunks from /api/resources (the section's data-res-src), which draws it from the catalogue as
   it stands, with the build's files beside the page (resources-data.json and its group files, data-res-file) as the
   fallback — a slim index first, then only the topic-group files the visitor's topic, filters or search reach —
   fetched the first time the visitor opens, scrolls to, searches or filters the list, or at once when
   the address itself carries list state — the site search's way of working (src/client/search.js).
   While it is on its way the count line says so; if it does not arrive the count line says that instead
   and offers Try Again, with the first set still standing and its details still opening in place.
   Choices made before the list lands live in the tools' own state and are applied when it does.

   The tools card stands still at the head of the list: the topics fold into the same
   panel as the filter groups, behind the one Filters button, whose count includes the
   chosen topic, so the card is compact from first paint and nothing travels or resizes
   as the list scrolls. Each card's
   report links stand at its foot, outside Additional Details, on the details' own line
   as icon buttons, in the same order they are seen — they are part of no card's
   searchable words, as before. */

import { t } from "./text.js";
import { deadline } from "./fetch-timeout.js";

const words = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/* A card's own words: its name, what it is, who it suits, its chips and its details, without the
   labels and links every card shares ("Recommended For", "Phone:", Report a Problem). */
const own = (el) => {
  if (!el) return "";
  const c = el.cloneNode(true);
  for (const x of c.querySelectorAll("b, .res-lead, .res-report")) x.remove();
  return c.textContent;
};
/* "psychologist" -> "psycholog": the start a word must share with a card's word on the second try. */
const stem = (w) => w.slice(0, Math.min(w.length, Math.max(5, w.length - 3)));
/* A word's root, by the endings English words trade among themselves: "anxious" and "anxiety"
   both come to "anxi", "psychologist" and "psychology" to "psycholog", "depressed" and
   "depression" to "depress". Endings are stripped one at a time, in this order, from the word
   as the ones before it leave it. Short words keep themselves. The site search's own copy of
   this (src/client/search.js) is the same list, so the two searches hear words alike. */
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
   longer one. The site search keeps the same table (src/client/search.js). */
const SYNONYMS = { visa: ["immigration"], alcohol: ["substance"], drinking: ["substance"] };
/* Whether one typed word hits a field: a short word (four letters or fewer) must stand as a
   word of its own in the field's word set, so "rent" does not find "parent" and "car" does
   not find "care" (QOL proposal 5); a longer one may sit inside a longer word ("counsel" in
   "counseling"). */
const hitsWord = (w, hay, set) => (w.length <= 4 ? set.has(w) : hay.includes(w)) || (SYNONYMS[w] || []).some((s) => set.has(s));
/* The second try: a card word from the same root, or one that begins the way the typed word
   begins. A word of three letters or fewer gets no shared-beginning try — its beginning is
   too little to go on — so "car" cannot reach "care" here either; at four letters the shared
   beginning is the word itself ("exam" finds "example"), and longer words share a shortened
   start ("psychologist" finds "psychology"). */
const looseHit = (w, it) => it.stems.has(stemOf(w)) || (w.length >= 4 && it.hayWords.some((h) => h.startsWith(stem(w))));
/* The small words that give a question its shape rather than its subject. A search runs on
   the subject words alone when at least one subject word is typed; a search made only of
   these words runs as typed. Two of them are the shape of asking rather than a subject in
   this catalogue: "need" stands with "want" ("I need food" asks about food), and "now" is
   the shape of urgency ("help now" asks for help). The site search sets the same words
   aside (src/client/search.js), so the two searches hear a question alike. */
const FUNCTION_WORDS = new Set(["a", "an", "the", "and", "or", "of", "to", "in", "on", "at", "for", "with", "about", "want", "need", "now", "is", "are", "was", "were", "be", "been", "am", "do", "does", "did", "i", "me", "my", "we", "us", "you", "your", "it", "its", "this", "that", "can", "could", "will", "would", "should", "how", "what", "when", "where", "who", "why", "s"]);
const subjectWords = (q) => { const kept = q.filter((w) => !FUNCTION_WORDS.has(w)); return kept.length ? kept : q; };
/* How far apart two words stand when one is the other with letters dropped, added, changed
   or swapped with their neighbour (Damerau's distance, an adjacent swap counted once): the
   measure of a slip of the fingers. The count stops at the allowance — a length difference
   beyond it, or a row of the table already past it, settles the word as too far without
   finishing the table. The site search's own copy of this is the same measure. */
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
/* The third try, for a slip of the fingers: a card word the typed word nearly is. A word
   shorter than five letters gets no such try — near a short word, too many other words
   stand. The allowance grows with the word: one slip in a word of five to seven letters,
   two in a longer one. */
const fuzzyHit = (w, it) => {
  if (w.length < 5) return false;
  const max = w.length >= 8 ? 2 : 1;
  return it.hayWords.some((h) => Math.abs(h.length - w.length) <= max && wordDistance(w, h, max) <= max);
};

for (const box of document.querySelectorAll("[data-resources]")) {
  const tools = box.querySelector("[data-res-tools]");
  const input = box.querySelector("[data-res-q]");
  const clear = box.querySelector("[data-res-clear]");
  const reset = box.querySelector("[data-res-reset]");
  const count = box.querySelector("[data-res-count]");
  const relaxed = box.querySelector("[data-res-relaxed]");
  const none = box.querySelector("[data-res-none]");
  const list = box.querySelector(".res-list");
  if (!tools || !input || !list || !count) continue;
  const buttons = [...box.querySelectorAll("[data-topic]")];
  const fbuttons = [...box.querySelectorAll("[data-fopt]")];
  const GROUPS = [...new Set(fbuttons.map((b) => b.dataset.fgroup))];
  const pressed = Object.fromEntries(GROUPS.map((g) => [g, new Set()]));
  const active = box.querySelector("[data-res-active]"), chips = box.querySelector("[data-res-chips]");
  const ftoggle = box.querySelector("[data-res-ftoggle]"), fpanel = box.querySelector("[data-res-fpanel]"), fcount = box.querySelector("[data-res-fcount]");
  const labelOf = new Map(buttons.filter((b) => b.dataset.category).map((b) => [b.dataset.category, b.textContent]));
  const again = box.querySelector("[data-res-again]");
  /* The no-matches block's way into the site search: it carries the words typed, as the
     address does (?q=), so the other search opens on the same words. */
  const noneSearch = box.querySelector("[data-res-none-search]");
  /* The cards the search, topics and filters work on. The page carries only the first set,
     so this is built when the whole list has been fetched and swapped in (buildItems,
     below); until then it is null and apply() keeps only the tools' own state. An address
     that carries list state fetches the list at once (fromAddress), so the state in the
     tools can settle as it did when every card was on the page. */
  let items = null;
  /* The dialog's opener and the scroll position it restores, shared across
     wireDialog calls (Q-3304): the lifecycle handlers are registered once and
     must still see the latest opening, whichever call wired its summary. */
  let dialogOpener = null;
  let dialogY = 0;
  /* True when the index was built from the page's first set because the whole list could not
     be loaded (WF89-16): the tools work over those cards, and a later use retries the load. */
  let partial = false;
  let fromAddress = false;
  let topic = "";

  /* Progressive reveal: the list opens with the first PAGE matches and a Show More button
     reveals the next PAGE, so a long list never lands all at once. The reveal is worked out
     inside apply(), so it follows the search, the topic and the filters exactly: any change
     to what matches starts the reveal again. A safety resource is never held back by the
     reveal — it stays visible whenever it matches. Without the script the first set shows. */
  const PAGE = 12;
  const moreRow = box.querySelector("[data-res-more-row]");
  let limit = PAGE;
  let lastSig = null;

  /* The whole list is on the page: index its cards, and wire Additional Details to the one
     dialog, as the script always has (below, where the dialog's own words stand). */
  function buildItems() {
    items = [...list.querySelectorAll("[data-res]")].map((li) => {
      const cats = (li.dataset.cats || "").split(" ").filter(Boolean);
      /* The card's words by where they stand on it, so a match can be weighed (below): the
         name, the words it is also known by, its topics, what it is and who it suits, and
         its details. The whole hay is the same words joined, as the search has always read. */
      const field = (s) => { const hay = words(s); return { hay, set: new Set(hay.split(" ").filter(Boolean)) }; };
      const fields = {
        name: field(own(li.querySelector("h3"))),
        aka: field(li.dataset.aka || ""),
        cats: field(cats.map((c) => labelOf.get(c) || "").join(" ")),
        main: field([li.querySelector(".res-what"), li.querySelector(".res-fit"), li.querySelector(".res-tags")].map(own).join(" ")),
        body: field(own(li.querySelector(".res-more-body"))),
      };
      const hay = words([li.querySelector("h3"), li.querySelector(".res-what"), li.querySelector(".res-fit"), li.querySelector(".res-tags"), li.querySelector(".res-more-body")].map(own).concat(li.dataset.aka || "", cats.map((c) => labelOf.get(c) || "")).join(" "));
      const hayWords = hay.split(" ").filter(Boolean);
      const vals = Object.fromEntries(GROUPS.map((g) => [g, (li.dataset[g] || "").split(" ").filter(Boolean)]));
      return { li, cats, hay, hayWords, haySet: new Set(hayWords), stems: new Set(hayWords.map(stemOf)), fields, vals };
    });
    wireDialog();
  }

  /* On a phone the topics are one sliding row inside the open panel: bring a topic the
     address chose into sight. A closed panel has no row to settle. */
  const settleChosen = () => {
    const row = box.querySelector(".res-topics");
    const chosen = topic && buttons.find((b) => b.dataset.topic === topic);
    if (row && chosen && fpanel?.classList.contains("is-open") && row.scrollWidth > row.clientWidth) {
      row.scrollLeft += chosen.getBoundingClientRect().left - row.getBoundingClientRect().left - parseFloat(getComputedStyle(row).paddingLeft || "0");
    }
  };

  /* Additional Details opens in place without JavaScript — and does until the whole list
     lands. With it, the details open in one dialog for the whole list: the card's name,
     what it is, who it suits, the details and its button. The page stays where it was and
     the focus goes back to the card. */
  function wireDialog() {
    const dialog = box.querySelector("[data-res-dialog]");
    const head = box.querySelector("[data-res-dtitle]");
    const body = box.querySelector("[data-res-dbody]");
    if (!dialog || !head || !body || typeof dialog.showModal !== "function") return;
    for (const it of items) {
      const summary = it.li.querySelector(".res-more > summary");
      if (!summary || summary.dataset.resWired) continue;
      summary.dataset.resWired = "1";
      summary.addEventListener("click", (e) => {
        e.preventDefault();
        dialogOpener = summary;
        head.textContent = it.li.querySelector("h3")?.textContent || "";
        if (it.li.dataset.cat) dialog.dataset.cat = it.li.dataset.cat; else delete dialog.dataset.cat;
        /* The pop-up in one tidy order: the topic line first (the primary topic in its
           colour, the card's other topics quiet, cost and where beside them), what it is,
           who it suits, then the facts — the phone, and the detail rows (hours, where,
           email) — and at the foot the button with the two report actions standing
           beside it as icon buttons on its own row, not as two more lines of text. */
        const parts = [];
        const tags = it.li.querySelector(".res-tags");
        if (tags) parts.push(tags.cloneNode(true));
        for (const s of [".res-what", ".res-fit"]) { const el = it.li.querySelector(s); if (el) parts.push(el.cloneNode(true)); }
        const tel = it.li.querySelector(".res-tel");
        if (tel) parts.push(tel.cloneNode(true));
        const moreBody = it.li.querySelector(".res-more-body");
        if (moreBody) parts.push(moreBody.cloneNode(true));
        const foot = document.createElement("div");
        foot.className = "res-dialog-foot";
        const go = it.li.querySelector(".res-go");
        if (go) foot.append(go.cloneNode(true));
        const rep = it.li.querySelector(".res-report");
        if (rep) { const rc = rep.cloneNode(true); rc.classList.add("res-dialog-report"); foot.append(rc); }
        if (foot.childNodes.length) parts.push(foot);
        body.replaceChildren(...parts);
        dialogY = window.scrollY;
        document.documentElement.classList.add("res-pinned");
        dialog.showModal();
      });
    }
    /* The dialog's own lifecycle handlers are registered once (Q-3304):
       wireDialog runs again on the partial-load retry path, and re-adding
       them would stack duplicate close/click handling on the same dialog. */
    if (!dialog.dataset.resWired) {
      dialog.dataset.resWired = "1";
      dialog.addEventListener("close", () => {
        document.documentElement.classList.remove("res-pinned");
        window.scrollTo(0, dialogY);
        dialogOpener?.focus();
      });
      box.querySelector("[data-res-close]")?.addEventListener("click", () => dialog.close());
      dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
    }
  }
  /* The address carries the list's state, so a link opens the same list: kept at whatever
     stage the list itself has reached. */
  const keepAddress = () => {
    const url = new URL(location.href);
    if (topic) url.searchParams.set("topic", topic); else url.searchParams.delete("topic");
    if (input.value.trim()) url.searchParams.set("q", input.value.trim()); else url.searchParams.delete("q");
    for (const g of GROUPS) if (pressed[g].size) url.searchParams.set(g, [...pressed[g]].join(",")); else url.searchParams.delete(g);
    if (url.href !== location.href) history.replaceState(history.state, "", url);
  };

  /* What the tools themselves show — which buttons are pressed, how many filters are in
     use, the chips that name them — is true before the whole list arrives, so it is kept
     here on every change; the list work waits for the list (applyList). */
  const apply = () => {
    for (const b of buttons) b.setAttribute("aria-pressed", String(b.dataset.topic === topic));
    for (const b of fbuttons) b.setAttribute("aria-pressed", String(pressed[b.dataset.fgroup].has(b.dataset.fopt)));
    const nf = (topic ? 1 : 0) + GROUPS.reduce((n, g) => n + pressed[g].size, 0);
    if (fcount) { fcount.hidden = !nf; fcount.textContent = nf ? String(nf) : ""; }
    if (active && chips) {
      const used = [];
      if (topic) used.push({ label: buttons.find((b) => b.dataset.topic === topic)?.textContent || topic, off: () => { topic = ""; } });
      if (input.value.trim()) used.push({ label: `“${input.value.trim()}”`, off: () => { input.value = ""; } });
      for (const b of fbuttons) if (pressed[b.dataset.fgroup].has(b.dataset.fopt)) used.push({ label: b.textContent, off: () => { pressed[b.dataset.fgroup].delete(b.dataset.fopt); } });
      chips.replaceChildren(...used.map((u) => {
        const li = document.createElement("li"), x = document.createElement("button"), sr = document.createElement("span");
        x.type = "button"; x.className = "res-chip"; sr.className = "sr-only"; sr.textContent = `${t("resources.chip.remove")}: `;
        x.append(sr, u.label);
        x.addEventListener("click", () => { u.off(); apply(); poke(); (chips.querySelector("button") || input).focus(); });
        li.append(x); return li;
      }));
      active.hidden = !used.length;
    }
    if (clear) clear.hidden = !input.value;
    keepAddress();
    if (items) applyList();
  };

  /* Where the words matched decides a card's place (QOL proposal 2): per typed word, the best
     field it hits — the name ahead of the words the card is also known by, those ahead of its
     topics, then what it is and who it suits, then its details; a word standing as its own
     word ahead of the same word inside a longer one. Equal scores keep the catalogue's order,
     so the order is steady. */
  const WEIGH = [["name", 16, 8], ["aka", 12, 6], ["cats", 10, 5], ["main", 6, 3], ["body", 4, 2]];
  /* A word no field carries can still have nearly been carried: in the tries that forgive
     a slip, a card is weighed by where the near word stands — its name ahead of its other
     words — so the card the slip was aimed at leads the cards it merely grazes. A word a
     field does carry is weighed by the fields alone; the near word adds nothing. */
  const nearTier = (w, it) => {
    if (w.length < 5) return 0;
    const max = w.length >= 8 ? 2 : 1;
    const near = (hay) => hay.split(" ").some((h) => h && Math.abs(h.length - w.length) <= max && wordDistance(w, h, max) <= max);
    return near(it.fields.name.hay) ? 2 : near(it.hay) ? 1 : 0;
  };
  /* A field word from the same root as the typed word ("groups" for "group") counts as
     the word itself in that field, by the matcher's own root (stemOf): the singular a
     student types and the plural a card carries are the one subject, and the root's
     endings never merge two different subjects. The site search keeps the same rule for
     titles (src/client/search.js). */
  const scoreOf = (it, q) => q.reduce((n, w) => {
    const sw = stemOf(w);
    const base = WEIGH.map(([f, whole, inside]) => {
      const fld = it.fields[f];
      return fld.set.has(w) || [...fld.set].some((x) => stemOf(x) === sw) ? whole : w.length > 4 && fld.hay.includes(w) ? inside : 0;
    }).reduce((a, b) => Math.max(a, b), 0);
    return n + (base || nearTier(w, it));
  }, 0);

  /* The list itself: what matches, the reveal over it, and the count of what is showing. */
  const applyList = () => {
    const q = subjectWords(words(input.value).split(" ").filter(Boolean));
    const cat = buttons.find((b) => b.dataset.topic === topic)?.dataset.category || "";
    const pool = items.filter((it) => (!cat || it.cats.includes(cat)) && GROUPS.every((g) => !pressed[g].size || it.vals[g].some((v) => pressed[g].has(v))));
    let shown = q.length ? pool.filter((it) => q.every((w) => hitsWord(w, it.hay, it.haySet))) : pool;
    let loose = false;
    if (q.length && !shown.length) {
      shown = pool.filter((it) => q.every((w) => looseHit(w, it)));
      loose = shown.length > 0;
    }
    /* The third try lets each word land by any of the three tries, so one slipped word
       in a longer search no longer empties the list. */
    if (q.length && !shown.length) {
      shown = pool.filter((it) => q.every((w) => hitsWord(w, it.hay, it.haySet) || looseHit(w, it) || fuzzyHit(w, it)));
      loose = shown.length > 0;
    }
    if (q.length) shown = shown.slice().sort((a, z) => scoreOf(z, q) - scoreOf(a, q));
    const on = new Set(shown);
    const sig = [topic, q.join(" "), GROUPS.map((g) => [...pressed[g]].sort().join(",")).join("|"), shown.map((it) => it.li.dataset.res).join(",")].join("§");
    if (sig !== lastSig) { lastSig = sig; limit = PAGE; }
    let seen = 0, visible = 0;
    for (const it of items) if (!on.has(it)) it.li.hidden = true;
    /* The reveal walks the matches in their ranked order, and the cards are laid in that
       order too, so what is read first is what matched best; with no words typed the order
       is the catalogue's own, restored the same way. A safety resource is never held back. */
    for (const it of shown) {
      const exempt = it.cats.includes("safety_survivor_support");
      if (!exempt) seen++;
      it.li.hidden = !exempt && seen > limit;
      if (!it.li.hidden) visible++;
    }
    for (const it of shown) list.append(it.li);
    const held = shown.filter((it) => !it.cats.includes("safety_survivor_support")).length;
    if (moreRow) moreRow.hidden = !(shown.length > 0 && held > limit);
    if (relaxed) relaxed.hidden = !loose;
    if (none) none.hidden = shown.length > 0;
    if (noneSearch) noneSearch.href = "/search/" + (input.value.trim() ? `?q=${encodeURIComponent(input.value.trim())}` : "");
    list.hidden = !shown.length;
    /* The count's whole is the catalogue's, from the slim index when it stands:
       with the list in chunks, the cards on the page are only the fetched part. */
    const total = index ? index.total : items.length;
    count.textContent = visible === total
      ? (total === 1 ? t("resources.count.one") : t("resources.count.all", { n: total }))
      : t("resources.count.some", { shown: visible, total });
  };

  /* The catalogue, fetched in chunks (the courses pattern): a slim index first —
     every card's group, filter values and headline words, no card markup — then
     only the topic-group files the visitor's topic, filters or search reach.
     The cards are the renderer's own markup, every word from text.json; each
     group's cards are parsed in a document of their own, where nothing loads
     or runs until placed. */
  let asking = null;
  let index = null;
  /* The index generation the held groups were fetched under (PUB-04): chunk
     reads are not atomic, so each group records the generation of the index
     that named it, and a group from an older generation is not held. The
     generation advances only when a visibility-return re-ask (below) finds the
     index itself has changed. Residual: two group fetches inside one load can
     still be answered from different catalogue generations server-side; the
     keying bounds that mix to one load and one index generation, and the
     re-ask on return catches a change that lands mid-session. */
  let indexGen = 0;
  let indexPrint = "";
  const groupDocs = new Map();
  const groupGen = new Map();
  const groupFetching = new Map();
  const held = (gid) => groupDocs.has(gid) && groupGen.get(gid) === indexGen;
  /* Each read runs under the shared deadline: a stalled primary read must be able
     to fall back to the page's file, and a stalled fallback must reach the failed
     state with its Try Again — without a limit, neither path can ever run (Q-1401). */
  const fetchJson = async (url) => {
    const limit = deadline();
    try {
      const r = await fetch(url, { headers: { accept: "application/json" }, signal: limit.signal });
      if (!r.ok) throw new Error(String(r.status));
      return await r.json();
    } finally { limit.clear(); }
  };
  /* Whether one typed word can hit a slim entry: the matcher's three tries over
     the entry's headline words (its name, other names, topics and summary — the
     details' words ride in the group files, so a word only they carry is settled
     by load()'s fetch-the-rest fallback when the fetched groups match nothing,
     and by neededGroups' fetch-everything path when no slim entry matches). */
  const slimMatch = (w, e) => {
    const hayWords = e.hay.split(" ").filter(Boolean);
    const it = { hay: e.hay, hayWords, haySet: new Set(hayWords), stems: new Set(hayWords.map(stemOf)) };
    return hitsWord(w, it.hay, it.haySet) || looseHit(w, it) || fuzzyHit(w, it);
  };
  /* The groups the tools' present state reaches: the topic's and filters' cards
     by their slim entries, a search's matches by theirs, and — with nothing
     pressed — the catalogue's own order, group by group, until the reveal is
     covered. A search no slim entry matches fetches every group: its word may
     live only in a card's details, and the full matching then runs as it did. */
  const neededGroups = () => {
    if (!index) return [];
    const cat = buttons.find((b) => b.dataset.topic === topic)?.dataset.category || "";
    const q = subjectWords(words(input.value).split(" ").filter(Boolean));
    const anyFilter = GROUPS.some((g) => pressed[g].size);
    const pool = index.entries.filter((e) => (!cat || e.cats.includes(cat)) && GROUPS.every((g) => !pressed[g].size || (e[g] || []).some((v) => pressed[g].has(v))));
    if (q.length) {
      const cand = pool.filter((e) => q.every((w) => slimMatch(w, e)));
      if (!cand.length) return index.groups.map((g) => g.id);
      return [...new Set(cand.flatMap((e) => e.g))];
    }
    if (cat || anyFilter) return [...new Set(pool.flatMap((e) => e.g))];
    const gids = [];
    let covered = 0;
    for (const g of index.groups) { gids.push(g.id); covered += g.cards.length; if (covered > limit) break; }
    return gids;
  };
  const fetchGroup = async (gid) => {
    if (held(gid)) return;
    if (groupFetching.has(gid)) return groupFetching.get(gid);
    const gen = indexGen;
    const p = (async () => {
      let got;
      try { got = await fetchJson(`${box.dataset.resSrc}/${gid}`); } catch {
        const meta = index.groups.find((g) => g.id === gid);
        got = await fetchJson(box.dataset.resFile.replace(/resources-data\.json$/, meta ? meta.file : `resources-data/${gid}-data.json`));
      }
      if (!got || got.schema !== "bss.resources-group/1") throw new Error("shape");
      /* A fetch that began under an older index generation must not land as
         current: its cards belong to the index that named them. */
      if (gen !== indexGen) return;
      groupDocs.set(gid, new DOMParser().parseFromString(Array.isArray(got.cards) ? got.cards.join("") : String(got.cards || ""), "text/html"));
      groupGen.set(gid, gen);
    })();
    groupFetching.set(gid, p);
    try { await p; } finally { groupFetching.delete(gid); }
  };
  const load = async () => {
    if (again) again.hidden = true;
    /* PUB-L3: when the index and every group the present state reaches are
       already held, the swap below is instant — the loading line and the
       skeleton would only flash for an operation that is already satisfied,
       so neither is shown. The determination uses the same neededGroups()
       the load itself fetches by, evaluated at this moment, and the swap
       still runs: an early return would leave the previous state's cards
       standing. (This is safe only with PUB-04's search fix in place:
       neededGroups() now settles a search over every group, so "every
       needed group is held" is never an under-fetched state presented as
       complete.) */
    const cached = !!index && neededGroups().every((g) => held(g));
    if (!cached) count.textContent = t("resources.loading");
    /* Doherty budget (Q-1271): feedback inside 400ms of the ask. The count
       line speaks at once; if the list is still on its way at 300ms,
       skeleton cards stand below the first set until it lands — the
       bus-routes wait pattern, in the list's own shapes. Measured
       12 Dec 2026 against production: /api/resources took about 5.5s
       end to end (875 KB), so this wait is real, not theoretical. The
       skeleton is decoration over a spoken status, so it is hidden from
       assistive tech, which already hears the count line. On the cached
       path above neither is armed: there is no wait to speak over. */
    let skel = null;
    const skelTimer = cached ? null : setTimeout(() => {
      skel = document.createElement("div");
      skel.className = "res-skeleton";
      skel.setAttribute("aria-hidden", "true");
      for (let i = 0; i < 3; i++) {
        const card = document.createElement("div");
        card.className = "res-skel-card";
        card.append(document.createElement("span"), document.createElement("span"), document.createElement("span"));
        skel.append(card);
      }
      list.after(skel);
    }, 300);
    try {
      /* The index as it stands now, from /api/resources (PF-4); the build's file beside
         the page (data-res-file) is the fallback, as it was the only source before.
         A well-formed index carrying no groups is an empty catalogue, not a failed
         read: it clears the list like any other current answer, and must not fall
         back to the build's file and restore cards the catalogue no longer holds.
         Only a payload that is not the resources index at all is refused. */
      if (!index) {
        let got;
        try { got = await fetchJson(box.dataset.resSrc); } catch { got = await fetchJson(box.dataset.resFile); }
        if (!got || got.schema !== "bss.resources-data/2" || !Array.isArray(got.groups) || !Array.isArray(got.entries)) throw new Error("shape");
        index = got;
        indexPrint = JSON.stringify(got);
      }
      const present = async () => {
      /* Rounds, not one pass: the state can move while a group is on its way (a
         keystroke, a topic press), and the swap below should already hold the
         groups the state has reached by the time it lands. */
      for (let round = 0; round < 8; round++) {
        const need = neededGroups().filter((g) => !held(g));
        if (!need.length) break;
        await Promise.all(need.map(fetchGroup));
      }
      /* The fetched groups' cards, in the catalogue's own order (the index's
         entries): a card under two groups is taken from the first of them that
         has been fetched, once. */
      const fresh = [];
      for (const e of index.entries) {
        const gid = e.g.find((g) => held(g));
        if (!gid) continue;
        const li = groupDocs.get(gid).querySelector(`[data-res="${CSS.escape(e.id)}"]`);
        if (li) fresh.push(li.cloneNode(true));
      }
      /* Replace, not merge (Q-1401, superseding WF89-17's merge): the fetched card is
         the card as it stands now, so a card whose content changed in Connect shows
         its new content — under the merge its old element, and so its old words, were
         kept. What the merge protected is carried across the swap by hand: a card
         whose Additional Details stand open keeps them open on the new element, and
         the focus restore below puts a focused control's focus back. */
      const focusEl = document.activeElement;
      const focusCard = focusEl?.closest?.("[data-res]");
      const focusId = focusCard?.dataset.res || null;
      /* Any focusable control in the card is carried across, not only the
         summary (P18-29): a focused website, phone or report link is named
         by its tag, class and destination, so its counterpart on the new
         card can take the focus back. */
      const focusMark = focusId && focusEl && focusEl !== focusCard
        ? { tag: focusEl.tagName, cls: focusEl.className, href: focusEl.getAttribute?.("href") }
        : null;
      const openIds = new Set([...list.querySelectorAll("[data-res]")].filter((li) => li.querySelector("details")?.open).map((li) => li.dataset.res));
      /* The dialog's opener is carried across the swap too: the resource it
         named, so the dialog still closes focus back to that resource's new
         summary — or, when the resource is gone, to a summary still on the
         page rather than a detached element. */
      const openerId = dialogOpener?.closest?.("[data-res]")?.dataset.res || null;
      list.replaceChildren(...fresh);
      for (const li of list.querySelectorAll("[data-res]")) {
        if (!openIds.has(li.dataset.res)) continue;
        const d = li.querySelector("details");
        if (d) d.open = true;
      }
      partial = false;
      buildItems();
      if (openerId) {
        const card = list.querySelector(`[data-res="${CSS.escape(openerId)}"]`);
        dialogOpener = card?.querySelector(".res-more > summary") || list.querySelector(".res-more > summary") || null;
      }
      apply();
      if (focusId && focusMark && !list.contains(document.activeElement)) {
        const card = list.querySelector(`[data-res="${CSS.escape(focusId)}"]`);
        const back = card && [...card.querySelectorAll("a, button, summary")].find((n) => n.tagName === focusMark.tag && n.className === focusMark.cls && n.getAttribute("href") === focusMark.href);
        back?.focus({ preventScroll: true });
      }
      if (fromAddress) { fromAddress = false; settleChosen(); }
      };
      await present();
      /* PUB-04: a search whose words live only in a card's details cannot be
         settled by the slim candidates — a detail-only card is lost whenever
         the fetched groups are treated as the whole catalogue, whether they
         matched something else or nothing. So a search with groups still
         unfetched fetches the rest and presents again: the slim candidates
         answer first, and the completed search then stands over every group. */
      const qNow = subjectWords(words(input.value).split(" ").filter(Boolean));
      if (qNow.length && index.groups.some((g) => !held(g.id))) {
        await Promise.all(index.groups.filter((g) => !held(g.id)).map((g) => fetchGroup(g.id)));
        await present();
      }
    } catch {
      /* WF89-16: index the cards already on the page so search, topics and filters work
         over the visible first set; the count line still says the list is partial. */
      if (!items) { try { buildItems(); partial = true; apply(); } catch { /* the first set stays as drawn */ } }
      count.textContent = t("resources.failed");
      if (again) again.hidden = false;
    } finally { clearTimeout(skelTimer); skel?.remove(); asking = null; }
  };
  const poke = () => { if (!asking && (!index || partial || neededGroups().some((g) => !held(g)))) asking = load(); };
  /* On return to the tab, re-ask the index (PUB-04): if the catalogue changed
     while the page stood open, the generation advances, every held group is
     stale by its keying, and the needed groups are fetched again under the new
     index. An unchanged index costs one revalidated read and changes nothing;
     a failed re-ask leaves the held state exactly as it stood. */
  document.addEventListener("visibilitychange", async () => {
    if (document.visibilityState !== "visible" || !index || asking) return;
    let got;
    try { got = await fetchJson(box.dataset.resSrc); } catch { try { got = await fetchJson(box.dataset.resFile); } catch { return; } }
    if (!got || got.schema !== "bss.resources-data/2" || !Array.isArray(got.groups) || !Array.isArray(got.entries)) return;
    const print = JSON.stringify(got);
    if (print === indexPrint) return;
    index = got;
    indexPrint = print;
    indexGen++;
    groupDocs.clear();
    groupGen.clear();
    poke();
  });

  for (const b of buttons) b.addEventListener("click", () => { topic = b.dataset.topic; apply(); poke(); });
  /* The no-matches block's topic buttons: pressing one clears the search and the filters
     and opens that topic, as the topic row itself would. */
  for (const b of box.querySelectorAll("[data-res-none-topic]")) b.addEventListener("click", () => {
    topic = b.dataset.resNoneTopic;
    input.value = "";
    for (const g of GROUPS) pressed[g].clear();
    apply();
    poke();
    buttons.find((x) => x.dataset.topic === topic)?.focus();
  });
  box.querySelector("[data-res-more]")?.addEventListener("click", () => {
    limit += PAGE;
    apply();
    poke();
    // The last reveal retires the button; keep the reader's place by moving focus to the count.
    if (items && moreRow?.hidden) count.focus({ preventScroll: true });
  });
  box.querySelector("[data-res-retry]")?.addEventListener("click", () => { if (!asking) asking = load(); });
  input.addEventListener("input", () => { apply(); poke(); });
  clear?.addEventListener("click", () => { input.value = ""; apply(); poke(); input.focus(); });
  const clearAll = () => { input.value = ""; topic = ""; for (const g of GROUPS) pressed[g].clear(); apply(); poke(); input.focus(); };
  reset?.addEventListener("click", clearAll);
  box.querySelector("[data-res-clearall]")?.addEventListener("click", clearAll);
  for (const b of fbuttons) b.addEventListener("click", () => { const set = pressed[b.dataset.fgroup]; if (set.has(b.dataset.fopt)) set.delete(b.dataset.fopt); else set.add(b.dataset.fopt); apply(); poke(); });
  ftoggle?.addEventListener("click", () => { const open = ftoggle.getAttribute("aria-expanded") !== "true"; ftoggle.setAttribute("aria-expanded", String(open)); fpanel?.classList.toggle("is-open", open); poke(); });

  const params = new URLSearchParams(location.search);
  const want = (params.get("topic") || "").toLowerCase();
  topic = (want && buttons.find((b) => b.dataset.topic === want || (b.dataset.aliases || "").split(" ").includes(want))?.dataset.topic) || "";
  input.value = params.get("q") || "";
  for (const g of GROUPS) for (const v of (params.get(g) || "").split(",")) if (fbuttons.some((b) => b.dataset.fgroup === g && b.dataset.fopt === v)) pressed[g].add(v);
  tools.hidden = false;
  apply();
  /* An address that carries list state opens that list: the whole catalogue is fetched at
     once, and the state applies when it lands. A plain arrival leaves the first set
     standing until a first use — a press, a keystroke, the list scrolling into view. */
  if (topic || input.value.trim() || GROUPS.some((g) => pressed[g].size)) { fromAddress = true; poke(); }
  box.addEventListener("pointerdown", poke);
  box.addEventListener("focusin", poke);
  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); poke(); } }, { rootMargin: "600px" });
    io.observe(box);
  }
}
