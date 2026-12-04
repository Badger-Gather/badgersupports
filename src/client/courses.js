/* Discover Classes by Interest (src/render/blocks/courses.mjs): the interest tiles are
   the front door — one interest open at a time, its courses beneath it — and inside the
   open interest, the availability buttons and the search box narrow the list: a course
   shows when it fits both. The search's rule is the one this page has always kept: every
   word typed must be a word of the course's subject, number or name, or the start of one
   ("fung" finds "Fungi"). Nothing chosen or typed here is stored or sent anywhere.
 *
 * The page arrives with the first interest's first courses. The catalogue rides in data
 * files beside the page, split per interest at build time (Q-1331): one file per
 * interest under courses-data/ (its cards, drawn by the build's renderer), and
 * courses-data.json itself — named by the section's data-courses-src — is now a slim
 * search index: every course's searchable words and open flag once, with each interest
 * naming its file and the catalogue positions of its courses. Opening an interest
 * fetches only that interest's file; typing in the search fetches the index (once) and
 * the open interest's file if it is not in yet, and the search matches against the
 * index's words for the open interest's courses, so no other interest's cards are ever
 * downloaded for a search. While a file is on its way the count line says so, and if it
 * does not arrive the count line says that instead and offers Try Again, with the first
 * courses still standing. A tile pressed before its file arrives is remembered and
 * opened when it lands.
 *
 * The open interest is revealed in steps, the way the Resources list is: the first
 * PAGE matches show and Show More reveals the next PAGE of the same filtered set;
 * any change to the interest, the availability or the search starts the reveal
 * again, so a long interest never lands all at once. The search and availability
 * bar above the list is sticky in the stylesheet; this script only has to unhide
 * it with the rest of the tools. */

import { t } from "./text.js";
import { CLIENT_TYPES } from "./error-reference.mjs";
import { deadline } from "./fetch-timeout.js";

/* A search's words, and a card's: lower case, a space where a letter meets a digit (so
   "botany333" reads as "botany 333"), and nothing kept but letters and digits. */
const words = (s) => String(s || "").toLowerCase().replace(/([a-z])([0-9])/g, "$1 $2").replace(/([0-9])([a-z])/g, "$1 $2").replace(/[^a-z0-9]+/g, " ").trim();
/* Every word typed must be a card's word, or — at three letters or more — the start of
   one, so a short word never matches inside a longer one ("30" does not find "300"). */
const matches = (cardWords, q) => q.every((w) => cardWords.some((h) => h === w || (w.length >= 3 && h.startsWith(w))));

for (const box of document.querySelectorAll("[data-courses]")) {
  const tools = box.querySelector("[data-cls-tools]");
  const filterbar = box.querySelector("[data-cls-filterbar]");
  const moreRow = box.querySelector("[data-cls-more-row]");
  const input = box.querySelector("[data-cls-q]");
  const clear = box.querySelector("[data-cls-clear]");
  const none = box.querySelector("[data-cls-none]");
  const reset = box.querySelector("[data-cls-reset]");
  const count = box.querySelector("[data-cls-count]");
  const again = box.querySelector("[data-cls-again]");
  const tiles = [...box.querySelectorAll("[data-interest]")];
  const availBtns = [...box.querySelectorAll("[data-avail]")];
  const groupEl = box.querySelector("[data-cls-group]");
  const groupHead = box.querySelector("[data-cls-grouphead]");
  const listEl = groupEl?.querySelector(".cls-list");
  if (!tools || !input || !count || !groupEl || !listEl) continue;
  let interest = tiles.find((b) => b.getAttribute("aria-pressed") === "true")?.dataset.interest || tiles[0]?.dataset.interest || "";
  let avail = "all";
  /* The cards of the open interest, held as the page carried them until that interest's
     own file lands; each interest's cards are then held in the pool as its file arrives
     (a course under two interests is held twice, once in each, as the files carry it). */
  let cards = [...listEl.querySelectorAll("[data-cls]")];
  const pool = new Map();
  /* The slim search index (courses-data.json), fetched on the first search: its groups
     name each interest's file, and its courses give the searchable words and open flag
     the search matches against, in the same order as each interest file's cards. */
  let searchIndex = null;
  let indexAsking = null;
  const groupAsking = new Map();
  /* Each card's searchable words, from the subject, number and name the renderer wrote
     on it (data-search) — or, once the index is in, from the index's entry for that
     card; rebuilt whenever the card set is. */
  let index = new Map();
  const reindex = (entries) => {
    index = new Map(cards.map((c, ix) => [c, words(entries?.[ix]?.[0] ?? c.dataset.search).split(" ").filter(Boolean)]));
  };
  reindex();
  /* Whether the open interest's full card set stands in the list (its file has landed
     and been placed). */
  let full = false;

  /* Progressive reveal: the open interest opens with the first PAGE matches and a
     Show More button reveals the next PAGE, so a long list never lands all at
     once. The reveal is worked out inside apply(), so it follows the interest,
     the availability and the search exactly: any change to what matches starts
     the reveal again. Without the script the first set shows. */
  const PAGE = 12;
  let limit = PAGE;
  let lastSig = null;

  const countWords = (n) => (n === 1 ? t("classes.count.one") : t("classes.count.all", { n }));
  function apply() {
    for (const b of tiles) b.setAttribute("aria-pressed", String(b.dataset.interest === interest));
    for (const b of availBtns) b.setAttribute("aria-pressed", String(b.dataset.avail === avail));
    if (clear) clear.hidden = !input.value;
    if (!full) return;
    const q = words(input.value).split(" ").filter(Boolean);
    const sig = [interest, avail, q.join(" ")].join("§");
    if (sig !== lastSig) { lastSig = sig; limit = PAGE; }
    let matched = 0;
    let visible = 0;
    for (const card of cards) {
      const open = card.hasAttribute("data-open");
      const on = (avail === "all" || (avail === "open" ? open : !open))
        && (!q.length || matches(index.get(card) || [], q));
      if (!on) { card.hidden = true; continue; }
      matched++;
      const reveal = matched <= limit;
      card.hidden = !reveal;
      if (reveal) visible++;
    }
    if (none) none.hidden = matched > 0;
    if (moreRow) moreRow.hidden = !(matched > limit);
    count.textContent = visible === cards.length
      ? countWords(cards.length)
      : t("classes.count.some", { shown: visible, total: cards.length });
  }
  function placeGroup(id) {
    const held = pool.get(id) || [];
    /* Focus inside the list does not die with the cards it sat on (Q-2548):
       the focused link is remembered by its card's place and its
       destination, and focus lands on the same link in the new cards. */
    const active = document.activeElement;
    const focusCard = active && listEl.contains(active) ? active.closest("[data-cls]") : null;
    const focusAt = focusCard ? cards.indexOf(focusCard) : -1;
    const focusHref = focusCard ? (active.closest("a")?.getAttribute("href") || null) : null;
    listEl.replaceChildren(...held);
    cards = held;
    if (focusCard) {
      const host = held[focusAt] || held[0];
      const target = host ? ((focusHref && [...host.querySelectorAll("a")].find((a) => a.getAttribute("href") === focusHref)) || host.querySelector("a, button, [tabindex]")) : null;
      if (target) target.focus({ preventScroll: true });
    }
    groupEl.dataset.clsGroup = id;
    const tile = tiles.find((b) => b.dataset.interest === id);
    const label = tile?.querySelector(".cls-tile-label")?.textContent || id;
    if (groupHead) groupHead.textContent = `${label} — ${countWords(held.length)}`;
    const entries = searchIndex?.groups?.find((g) => g.id === id)?.entries?.map((ix) => searchIndex.courses[ix]);
    reindex(entries);
    full = true;
    apply();
  }
  function openInterest(id) {
    interest = id;
    if (pool.has(id)) { placeGroup(id); return; }
    full = false;
    apply();
    loadGroup(id);
  }

  /* The catalogue reads carry the shared deadline (fetch-timeout.js): a hang becomes
     the failure line below, with Try Again, instead of the loading line standing. */
  const fetchJson = async (url) => {
    const timer = deadline();
    try {
      const r = await fetch(url, { headers: { accept: "application/json" }, signal: timer.signal });
      if (!r.ok) throw new Error(String(r.status));
      return await r.json();
    } finally { timer.clear(); }
  };
  const fail = () => {
    count.textContent = `${t("classes.failed")} ${t("error.reference", { id: CLIENT_TYPES.load })}`;
    if (again) again.hidden = false;
  };
  /* One interest's file, fetched at most once: its cards are the build's renderer's
     own markup, every word from text.json; parsed in a document of its own, where
     nothing loads or runs until placed. */
  const loadGroup = (id) => {
    if (pool.has(id)) return Promise.resolve();
    if (groupAsking.has(id)) return groupAsking.get(id);
    if (again) again.hidden = true;
    if (id === interest && !full) count.textContent = t("classes.loading");
    const asking = (async () => {
      try {
        const file = searchIndex?.groups?.find((g) => g.id === id)?.file || `courses-data/${id}-data.json`;
        const got = await fetchJson(`${box.dataset.coursesSrc.replace(/[^/]*$/, "")}${file}`);
        const doc = new DOMParser().parseFromString((got.cards || []).join(""), "text/html");
        const built = [...doc.body.children];
        if (!built.length) throw new Error("empty");
        pool.set(id, built);
        if (id === interest) placeGroup(id);
      } catch {
        if (id === interest) fail();
      } finally { groupAsking.delete(id); }
    })();
    groupAsking.set(id, asking);
    return asking;
  };
  /* The slim index, fetched at most once and only for the search: when it lands with
     the open interest's cards already placed, the search's words are rebuilt from it
     and the list is re-filtered. */
  const loadIndex = () => {
    if (searchIndex) return Promise.resolve();
    if (indexAsking) return indexAsking;
    if (again) again.hidden = true;
    indexAsking = (async () => {
      try {
        const got = await fetchJson(box.dataset.coursesSrc);
        if (!got.groups?.length) throw new Error("empty");
        searchIndex = got;
        if (full) {
          const entries = searchIndex.groups.find((g) => g.id === interest)?.entries?.map((ix) => searchIndex.courses[ix]);
          reindex(entries);
          apply();
        }
      } catch { fail(); } finally { indexAsking = null; }
    })();
    return indexAsking;
  };
  const poke = () => { loadGroup(interest); };
  /* A search needs the index for its words and the open interest's file for its
     cards — each fetched on demand, nothing else. */
  const pokeSearch = () => { loadIndex(); loadGroup(interest); };
  const retry = () => {
    if (again) again.hidden = true;
    if (words(input.value).length) pokeSearch(); else poke();  };

  for (const b of tiles) b.addEventListener("click", () => { openInterest(b.dataset.interest); });
  for (const b of availBtns) b.addEventListener("click", () => { avail = b.dataset.avail; apply(); poke(); });
  input.addEventListener("input", () => { apply(); pokeSearch(); });
  clear?.addEventListener("click", () => { input.value = ""; apply(); poke(); input.focus(); });
  reset?.addEventListener("click", () => { input.value = ""; avail = "all"; apply(); poke(); input.focus(); });
  box.querySelector("[data-cls-retry]")?.addEventListener("click", retry);
  box.querySelector("[data-cls-more]")?.addEventListener("click", () => {
    limit += PAGE;
    apply();
    poke();
    // The last reveal retires the button; keep the reader's place by moving focus to the count.
    if (full && moreRow?.hidden) count.focus({ preventScroll: true });
  });
  box.addEventListener("pointerdown", poke);
  box.addEventListener("focusin", poke);
  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); poke(); } }, { rootMargin: "600px" });
    io.observe(box);
  }
  tools.hidden = false;
  if (filterbar) filterbar.hidden = false;
  apply();
}
