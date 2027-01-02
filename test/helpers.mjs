/* Shared by the suites: a fresh database each, the shipped content as the API sees it, and
   fictional answers. Nobody in these files is a real person. */

import { freshPglite, useAdapter } from "../netlify/lib/db.mjs";
import { useContent } from "../netlify/lib/content.mjs";
import { loadContent } from "../ops/build.mjs";
import { useStore, memoryStore } from "../netlify/lib/published.mjs";
import { forgetDrawState } from "../netlify/lib/draw-state.mjs";
import { forgetRateSweep } from "../netlify/lib/http.mjs";

export async function freshServer({ textEdits = {} } = {}) {
  process.env.LOCAL_DB = "pglite";
  const db = await freshPglite();
  useAdapter(db);
  // a published revision is kept outside the database, so each case starts with none
  useStore(memoryStore());
  forgetDrawState();
  forgetRateSweep();
  // Isolated editor fixtures start from source; shipped saved words have separate build/runtime coverage.
  const c = loadContent({ textEdits, edits: {} });
  useContent({
    schema: "bss.server/1", prototype: true, site: c.site, routes: c.routes, builtPaths: c.pages.map((p) => p.path),
    forms: c.forms, mood: c.mood, media: c.media, text: c.text, editable: c.editable, assets: { css: "/assets/css/test.css", js: { "site.js": "/s.js", "analytics.js": "/a.js", "form.js": "/f.js", "mood.js": "/m.js" } },
    formPages: Object.fromEntries(c.pages.flatMap(p => (p.blocks || []).flatMap(b => b.type === "applyform"
      ? [["volunteer-application", b.volunteerClosedIntro], ["staff-application", b.staffClosedIntro]].map(([key, closedIntro]) => [key, { id: p.id, path: p.path, title: p.title, blockId: b.id, blockTitle: null, closedIntro: closedIntro || null }])
      : b.type === "form" ? [[b.form, { id: p.id, path: p.path, title: p.title, blockId: b.id, blockTitle: b.title || null, closedIntro: b.closedIntro || null }]] : []))),
  });
  return db;
}

export const ORIGIN = "http://site.test";

/* The workshop dates are far ahead: the form refuses a date inside its two-week lead time
   (WF89-36), so a fixture date near today would make every request using it invalid. */
export function workshopAnswers(over = {}) {
  return {
    _form: "workshop-request", _version: "1",
    name: "Avery Example", email: "avery@example.org", affiliation: "Example Hall Council", attendees: "25",
    topics: ["stress_self_care"], option_1: "2099-01-02T18:00", option_2: "2099-01-03T18:00", option_3: "2099-01-04T18:00",
    location: "Example Hall lounge", projection: "yes", group_notes: "First workshop for the group.", access_needs: "None known.",
    ...over,
  };
}

export const post = (path, body, { json = true, origin = ORIGIN, headers = {} } = {}) => new Request(ORIGIN + path, {
  method: "POST",
  headers: { "content-type": json ? "application/json" : "application/x-www-form-urlencoded", origin, ...(json ? { accept: "application/json" } : {}), ...headers },
  body: json ? JSON.stringify(body) : new URLSearchParams(Object.entries(body).flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => [k, x]) : [[k, v]]))).toString(),
});
