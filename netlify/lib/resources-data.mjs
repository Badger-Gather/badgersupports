/* The Resources page's whole list, as it stands now (workflow audit PF-4). The page itself is
 * drawn from the current catalogue (live-content.mjs), but the full list its script fetches on
 * first use used to be only the file the build wrote beside the page — frozen at the last
 * deploy, so the first screen and the full list disagreed whenever Connect's catalogue changed
 * between publishes. This answers /api/resources with the same list drawn the same way, from
 * the catalogue as it stands: the resources block rendered at request time, its held-back data
 * (ctx.defer) read back instead of written to a file. The build's file remains the client's
 * fallback, exactly as the campus-events answer treats its build's list (campus-events.mjs).
 * Returns the data file's own shape, { schema, cards }, plus the freshness signal of the
 * catalogue it was drawn from (Q-3325: `stale`, from shared.resources.stale — a fallback
 * answer drawn from a kept copy says so, instead of reading as fresh data), or null when
 * this build has no Resources page to draw from.
 *
 * Q-1330: the rendered answer is held in this process, keyed on the shared catalogue's own
 * key (live-content.mjs combineShared: the hash of the catalogue as read) together with
 * the published revision the render is composed from (Q-2676: a revision change with an
 * unchanged catalogue key must re-render at once, not serve the pre-revision render), for the same
 * five minutes the events and campus-events answers are held (SHARED_FRESH_MS). A repeat
 * origin hit inside the window — every CDN expiry used to re-run the revision read, the
 * full site compose and the resources render — is answered from the held promise, and a
 * catalogue whose key has changed (a Connect edit the shared read has picked up, or a
 * Refresh Now that forgot the catalogue) re-renders at once, key or no window. A render
 * that fails, or finds no Resources page, shortens its own hold to FAILED_MS, the events
 * pattern, so a transient failure is not held for the full window. The cards ride as one
 * joined string, the build file's cards joined the way the client already joins them
 * (src/client/resources.js fetchList accepts either shape; the build's file keeps its
 * array shape and its fallback role, unchanged). */

import { serverContent } from "./content.mjs";
import { currentRevision } from "./published.mjs";
import { sharedNow, SHARED_FRESH_MS } from "./live-content.mjs";
import { composeSite, sectionPrograms } from "../../src/render/site.mjs";
import { makeContext, chicagoDate } from "../../src/render/context.mjs";
import { BLOCKS } from "../../src/render/registry.mjs";

const FRESH_MS = SHARED_FRESH_MS; // the bound events and campus-events already accept
const FAILED_MS = 30_000;

let held = null;

/* This copy forgets the answer it holds. Tests start each case with nothing held. */
export function forgetResourcesData() { held = null; }

async function renderResourcesData(snap, shared, today, revision) {
  revision = revision === undefined ? await currentRevision() : revision;
  const site = composeSite(snap, revision?.edits, revision?.structure || null, shared, today);
  const page = site.pages.find((p) => (p.blocks || []).some((b) => b.type === "resources"));
  if (!page) return null;
  const block = page.blocks.find((b) => b.type === "resources");
  const ctx = makeContext({
    site: site.site, media: snap.media, builtPaths: site.builtPaths || snap.builtPaths,
    programs: new Map([...site.programs, ...sectionPrograms(page)]),
    routes: snap.routes, data: site.data, text: site.text, today,
    prototype: snap.prototype, assets: snap.assets, liveEvents: snap.liveEvents, path: page.path || null,
  });
  BLOCKS.resources.render(block, ctx);
  const deferred = ctx.deferred.find((d) => d.file === "resources-data.json");
  if (!deferred) return null;
  const index = JSON.parse(deferred.body);
  /* The group chunks ride beside the index, keyed by group: each is its cards
     joined the way the client already joins them, as the one file's were. */
  const groups = {};
  for (const d of ctx.deferred) {
    const m = /^resources-data\/([a-z0-9-]+)-data\.json$/.exec(d.file);
    if (m) groups[m[1]] = (JSON.parse(d.body).cards || []).join("");
  }
  return { schema: index.schema, index, groups, stale: shared?.resources?.stale === true };
}

export async function resourcesDataNow({ today = chicagoDate(), now = Date.now() } = {}) {
  const snap = serverContent().render;
  if (!snap) return null;
  const shared = await sharedNow(snap, { now, kinds: ["resources"] });
  const revision = await currentRevision();
  const revKey = revision ? `${revision.n ?? ""}:${revision.stamp ?? ""}:${revision.sstamp ?? ""}` : "none";
  const key = `${shared?.key || ""}|rev:${revKey}`;
  if (held && held.key === key && held.until > now) return held.promise;
  const promise = renderResourcesData(snap, shared, today, revision).then(
    (r) => { if (!r && held?.promise === promise) held.until = now + FAILED_MS; return r; },
    (e) => { if (held?.promise === promise) held.until = now + FAILED_MS; throw e; },
  );
  held = { key, until: now + FRESH_MS, promise };
  return promise;
}
