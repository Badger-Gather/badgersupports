/* A one-line notice above the header. Switched on and off, and dated (startsOn / endsOn, as any block), in Connect.
   Its link, when it has one, is the go pill every other block ends with — never plain words in the sentence. */

import { html } from "../html.mjs";
import { go } from "../context.mjs";

export default {
  type: "announcement",
  label: "Announcement strip",
  placement: "top",
  fields: { text: "text!", link: "link", startsAt: "datetime", endsAt: "datetime" },
  data: [],
  analytics: "page",
  loading: "eager",
  render(b, ctx) {
    return html`<aside class="announce" aria-label="${ctx.t("announce.label")}" data-block="${b.id}"><div class="wrap"><p>${b.text}</p>${b.link ? go(ctx, b.link.href, b.link.label) : ""}</div></aside>`;
  },
};
