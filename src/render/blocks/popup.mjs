/* A pop-up: one short notice on one page, shown to that page's visitors as a card over the
 * page — the page's own words and an optional link, put there from the staff page's Sections
 * panel, with an optional start and end date and time (the registry's liveBlocks applies them,
 * in Chicago time, like the announcement strip's dates). It follows the site's visitor
 * pop-up model (the Alumni pop-up in src/render/layout.mjs): never a modal, so nothing traps
 * focus and the Safety Exit stays pressable while it is up. The browser module
 * (src/client/popup.js) shows it once per visitor per pop-up, remembers a dismissal on the
 * device, and keeps it shut for reduced-motion visitors, inside a frame, and while the page
 * is being edited; a staff member previewing it asks for it by address (popup.js). */

import { html } from "../html.mjs";
import { link } from "../context.mjs";

/* A short stamp of what the pop-up says, so an edited pop-up is a new pop-up to a visitor who
   dismissed the old words: the browser remembers the stamp it dismissed (src/client/popup.js). */
export function popStamp(b) {
  const s = `${b.text || ""}|${b.link?.label || ""}|${b.link?.href || ""}`;
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

export default {
  type: "popup",
  label: "Pop-up",
  placement: "popup",
  fields: { text: "text!", link: "link", startsAt: "datetime", endsAt: "datetime" },
  data: [],
  client: "popup.js",
  analytics: "none",
  loading: "eager",
  render(b, ctx) {
    return html`<dialog class="page-pop" data-page-pop data-pop-id="${b.id}" data-pop-stamp="${popStamp(b)}" data-analytics="off" aria-label="${ctx.t("popup.label")}"><p class="page-pop-text">${b.text}</p><div class="page-pop-actions">${b.link?.href ? link(ctx, b.link.href, b.link.label, { class: "btn" }) : ""}<button type="button" class="btn btn--quiet" data-pop-close>${ctx.t("popup.close")}</button></div></dialog>`;
  },
};
