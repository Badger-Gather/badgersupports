/* The site-wide search index (queue item 39, slice 39-A): every public, indexable page with the
   words on it, written to dist/search-index.json and read in the visitor's browser by
   src/client/search.js, so nothing typed leaves the visitor's machine. A page stays out when it
   is noindex (the staff page, the 404 page), when it is the search page itself, and when it is a
   form preview; form answers are never page content, so they are never here. A room's page
   carries its room record's words and a person's page their public profile's, because those
   pages are made from the records, not from blocks of their own. Only the blocks a visitor
   would see today are read, so a hidden or out-of-season section is not found before its page
   shows it. Rebuilt at every build, so a new page is findable from the next publish.
   The resource catalogue rides in the same index (QOL proposal 1, 15 November 2026): one entry
   per resource the Resources page shows, titled with the resource's name and worded with what
   it is, who it suits, the words it is also known by (its aka), its categories and the facts
   its card itself prints (resourceFacts in src/render/blocks/resources.mjs: its cost and where
   tags and its details), so a fact the card states — that a service is free, where it is, when
   it is open — is a fact the site search can answer from. Its address
   is the Resources page with the resource's name as the search there (?q=, the address scheme
   the list itself keeps), so the result lands on the resource on that page. The Resources
   page's own entry above stays: it is the page; these are what is on it.
   A page entry also carries its headings on their own (heads), apart from its words: a word
   a page puts in a heading is a stronger sign of what the page is about than the same word
   in its body, and the client ranks it so. The headings are already the first of the page's
   words; heads is the same strings kept apart for the ranking, not new words.

   The builder lives here, apart from the build, because the published site rebuilds the same
   index at every publish from the site as composed then (netlify/lib/search-index.mjs;
   workflow audit PF-3) — one builder, so the two can never drift. It reads a content-shaped
   object: { pages, places, team, resources: { resources }, site, legal }. A legal page's
   words are its document's: the published document when Connect has published one, the
   block's stored copy otherwise — the same choice the block itself makes when it draws
   (src/render/blocks/legal.mjs), because the stored copy is structural to the edit
   machinery and never reaches the index through pageStrings. */

import { liveBlocks } from "./registry.mjs";
import { pageStrings } from "../shared/edits.mjs";
import { APPLY_TRACKS } from "../shared/apply-track.mjs";
import { bareTitle } from "../shared/structure.mjs";
import { publicPeople } from "./team.mjs";
import { resourceVisible, resourceFacts } from "./blocks/resources.mjs";

/* A page string that names a section or a question, as opposed to body wording: its target's
   last part is a title, heading, name, label or the question itself. */
const HEADING_LEAF = new Set(["title", "heading", "name", "label", "q"]);

export function searchIndex(content, { today } = {}) {
  const strings = (page) => pageStrings({ ...page, blocks: liveBlocks(page, today) });
  /* One rule for what search may point at, used for the pages themselves and for the page
     the resource results land on. */
  const indexable = (page) => !page.noindex && !page.file && page.id !== "pg-search" && page.generated !== "form-preview";
  const out = [];
  for (const page of content.pages) {
    if (!indexable(page)) continue;
    const ss = strings(page);
    /* Headings and block titles go in first, in full, before body text fills the cap
       (WF89-60): a page's ending sections stay findable instead of being cut off. */
    const headings = ss.filter((s) => HEADING_LEAF.has(s.target.split("/").pop())).map((s) => s.value);
    const body = ss.filter((s) => !HEADING_LEAF.has(s.target.split("/").pop())).map((s) => s.value);
    const parts = [page.description || "", ...headings];
    const rest = [...body];
    const blocks = liveBlocks(page, today);
    for (const b of blocks) {
      if (b.type === "directions") {
        const p = content.places?.[b.place];
        if (p) rest.push(p.name || "", p.building || "", p.where || "", p.address || "", p.note || "", ...(p.steps || []).map((s) => s.text || ""));
      }
      if (b.type === "person") {
        const p = publicPeople(content.team).find((x) => x.slug === b.person);
        if (p) rest.push(p.name || "", p.title || "", p.role || "", ...(p.bio || []));
      }
      if (b.type === "legal") {
        /* The choice is the renderer's: a published document stands in for the stored
           copy by existing, not by having words — a document published blank draws
           blank, and the stored copy is not shown beside it, so it is not indexed
           either. Only with no document at all does the stored copy stand in. */
        const doc = content.legal?.[b.doc];
        const words = doc ? (typeof doc.words === "string" ? doc.words : "") : (typeof b.fallback === "string" ? b.fallback : "");
        if (words.trim()) rest.push(words.replace(/^## /gm, ""));
      }
      /* One entry per question (WF89-63): addressed to the page plus the question's own
         hash, so the site script opens the matched answer on arrival. */
      if (b.type === "questions") {
        for (const q of b.items || []) {
          if (!q?.id || !q?.q) continue;
          const answers = (Array.isArray(q.a) ? q.a : [q.a]).filter((x) => typeof x === "string");
          out.push({ path: `${page.path}#${q.id}`, title: q.q, text: [q.q, ...answers].join(" ").replace(/\s+/g, " ").trim().slice(0, 6000), kind: "question" });
        }
      }
    }
    const text = [...parts, ...rest].join(" ").replace(/\s+/g, " ").trim().slice(0, 6000);
    out.push({ path: page.path, title: bareTitle(page.title, [content.site.built?.name, content.site.name], { first: page.id === "pg-home" }), text, heads: headings.join(" ").replace(/\s+/g, " ").trim(), kind: "page" });
  }
  /* The resources land on an indexable page whose resources block a visitor would see
     today — the same tests as the index itself, not the first page carrying the block. */
  const resPage = content.pages.find((p) => indexable(p) && liveBlocks(p, today).some((b) => b.type === "resources"));
  const records = content.resources?.resources;
  if (resPage && Array.isArray(records)) {
    for (const r of records) {
      if (!r?.id || !r?.name || !resourceVisible(r)) continue;
      const cats = (r.categories || []).map((c) => String(c).replace(/_/g, " ")).join(" ");
      /* The label words come from the site's own text, resolved by the caller as
         content.text; a caller without it (a test's synthetic content) leaves the
         labels out rather than inventing them, and the record's own facts still ride. */
      const facts = resourceFacts(r, (k) => content.text?.[k] || "");
      const text = [r.summary || "", r.bestFor || "", r.aka || "", cats, ...facts].join(" ").replace(/\s+/g, " ").trim().slice(0, 6000);
      out.push({ path: `${resPage.path}?q=${encodeURIComponent(r.name).replace(/'/g, "%27")}`, title: r.name, text, kind: "resource" });
    }
  }
  /* The two applications ride in the same index, one entry per track, addressed to the
     one application route with the track named in its address: the consolidation took
     the forms' own pages away, and a form the index does not carry is a destination
     search cannot answer with — the question "How do I volunteer?" is answered by the
     volunteer application, as it was when the form stood on its own page under this
     title. The route's own entry above stays: it is the page; these are the forms it
     serves. The words are the form's own — its title, its hero's lead and its
     introduction, the words a visitor meets first on arrival. A caller without the
     served forms (a test's synthetic content) leaves the entries out rather than
     inventing them, as with the resource labels above. */
  const applyPage = content.pages.find((p) => indexable(p) && liveBlocks(p, today).some((b) => b.type === "applyform"));
  if (applyPage && content.forms) {
    for (const [track, key] of Object.entries(APPLY_TRACKS)) {
      const def = content.forms[key];
      if (!def?.title) continue;
      const intro = (Array.isArray(def.intro) ? def.intro : []).filter((x) => typeof x === "string");
      const text = [def.title, def.hero?.lead || "", ...intro].join(" ").replace(/\s+/g, " ").trim().slice(0, 6000);
      out.push({ path: `${applyPage.path}?track=${track}`, title: def.title, text, kind: "page" });
    }
  }
  return out.sort((a, z) => a.title.localeCompare(z.title, "en") || a.path.localeCompare(z.path, "en"));
}
