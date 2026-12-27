/* The search index the pages function serves (workflow audit PF-1 and PF-3). Two faults met at
 * this address: the pages function caught /search-index.json and, having no page for it,
 * answered its 404 page — so site Search never worked live — and the only index in existence
 * was the one the build wrote, so a page published between deploys could not be found until
 * the next deploy rebuilt it.
 *
 * The settlement: this function serves the address deliberately (it is not in the pages
 * function's excludedPath, and the guard test — test/deferred-data.test.mjs — holds it to a
 * named function-served list instead). What it serves is the index rebuilt at the last publish
 * (refreshSearchIndex, called by the router wherever a revision is published), kept in the
 * published store; before the first such publish, the build's own index from the snapshot
 * stands in. One builder (src/render/search-index.mjs) makes both, so they cannot drift.
 *
 * A rebuild also drops the person-page entry of anyone who is not in the current published
 * roster (Q-1504, Deep Scan DS-04; owner's ruling 17 December 2026): a profile withdrawn in
 * Connect leaves the saved index at the next rebuild, rather than the stored index keeping
 * the person's name and biography until some later publish happens to replace it. */

import { serverContent } from "./content.mjs";
import { searchIndexGet, searchIndexGetEntry, searchIndexSetIf, purgeTags, currentRevision } from "./published.mjs";
import { siteNow } from "./pages.mjs";
import { searchIndex } from "../../src/render/search-index.mjs";
import { chicagoDate } from "../../src/render/context.mjs";
import { publicPeople, TEAM_PATH } from "../../src/render/team.mjs";

export const SEARCH_INDEX_SCHEMA = "bss.search-index/1";

/* The index to serve now: the publish-time rebuild when one is stored, else the build's. */
export async function searchIndexAnswer() {
  try {
    const stored = await searchIndexGet();
    if (stored?.schema === SEARCH_INDEX_SCHEMA && Array.isArray(stored.pages)) return stored;
  } catch { /* a store that cannot be read leaves the build's index standing */ }
  const snap = serverContent().render;
  if (Array.isArray(snap?.data?.searchIndex)) return { schema: SEARCH_INDEX_SCHEMA, pages: snap.data.searchIndex };
  return null;
}

/* The person-page entries of a rebuilt index, judged against the current published roster
   (Q-1504, DS-04): an entry addressed to a person's own page stays only while that person
   is in the roster; every other entry — including the team page itself — is untouched.
   With no roster to judge against (team missing, not merely empty) the index is left as
   built: an empty roster is a judgement (everyone withdrawn), a missing one is not. */
export function dropWithdrawnProfiles(pages, team) {
  if (!team) return pages;
  const slugs = new Set(publicPeople(team).map((p) => p.slug));
  return pages.filter((entry) => {
    if (typeof entry?.path !== "string" || !entry.path.startsWith(TEAM_PATH) || entry.path === TEAM_PATH) return true;
    const slug = entry.path.slice(TEAM_PATH.length).replace(/\/$/, "");
    if (!slug || slug.includes("/")) return true;
    return slugs.has(slug);
  });
}

/* Rebuild the index from the site as it stands after a publish, and keep it beside the
   revision. Best-effort by design: a publish never fails because its index could not be
   rebuilt — the last good index (or the build's) keeps serving, and the failure is logged.
   The stored index carries the revision it was rebuilt from (Q-1486, T14-35): a rebuild
   from an older revision that finishes after a newer one must not replace the newer
   index, so the write is refused when the stored index is already newer. A rebuild whose
   CDN tag could not be cleared is incomplete and reports false (Q-1486, T14-3): the old
   cached index may still be served, and the caller must not report a clean refresh. */
export async function refreshSearchIndex({ revision } = {}) {
  try {
    const rev = revision != null ? Number(revision) : Number((await currentRevision())?.n || 0);
    /* The stored entry is read BEFORE the index is built (Q-3324): when the stored
       index is already newer than this revision, the whole build — site composition
       and index construction — is work whose result cannot be used, so it is skipped
       outright instead of being built and then refused at the write. */
    const early = await searchIndexGetEntry().catch(() => undefined);
    if (early === undefined) return false;
    if (early?.value && Number(early.value.revision || 0) > rev) {
      console.error(`search index: revision ${rev}'s rebuild was skipped — the stored index is already from revision ${early.value.revision}`);
      return false;
    }
    const site = await siteNow();
    if (!site) return false;
    const pages = dropWithdrawnProfiles(searchIndex(
      { pages: site.pages, places: site.places, team: site.data?.team, resources: { resources: site.data?.resources || [] }, site: site.site, legal: site.data?.legal || {} },
      { today: chicagoDate() },
    ), site.data?.team);
    /* The revision check and the replacement are one conditional write (P19-30):
       the entry read here is the one the write must still find in the store, so a
       newer index landing between the check and the write refuses this write
       instead of being overwritten by it. A refused write is re-decided once
       against the entry that landed: a newer revision's index stands (false,
       as before); anything else is this rebuild's to retry no further. */
    const entry = await searchIndexGetEntry().catch(() => undefined);
    if (entry === undefined) return false;
    const stored = entry?.value || null;
    if (stored && Number(stored.revision || 0) > rev) {
      console.error(`search index: revision ${rev}'s rebuild was not written over the newer index from revision ${stored.revision}`);
      return false;
    }
    if (!(await searchIndexSetIf({ schema: SEARCH_INDEX_SCHEMA, pages, revision: rev }, entry))) {
      const landed = await searchIndexGet().catch(() => null);
      console.error(`search index: revision ${rev}'s rebuild was not written over the index from revision ${landed?.revision ?? "unknown"} that landed during the rebuild`);
      return false;
    }
    try {
      await purgeTags(["search-index"]);
    } catch (e) {
      console.error(`search index: the rebuilt index was stored but its cache tag could not be cleared (${e.code || e.message}); the refresh is incomplete`);
      return false;
    }
    return true;
  } catch (e) {
    console.error(`search index: the publish-time rebuild failed (${e.code || e.message}); the last good index stands`);
    return false;
  }
}
