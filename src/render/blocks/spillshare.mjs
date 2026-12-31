/* Badger SPILL's form, offered to other websites: the spill band's card carrying the
 * copy-paste code that puts the "Submit a SPILL" form on a site of their own. The
 * code offered first is the whole thing as one block — the framed form and the
 * script that sizes the frame to what it shows (the full script is the default). The framed form alone, the smaller code, folds
 * away under it on the site's native <details> pattern, and a plain linked button
 * stands last for a page with no room for the form. The pieces of code are this
 * module's own constants, not editor fields: they are exact, and a changed letter
 * breaks them, so they stand here where a mistyped edit cannot reach them. The
 * words around them are the block's fields, as on the spill band.
 * The card carries no logo: on the Get Involved page the band above already shows
 * it, and a site picture stands once on a page. Without JavaScript the code still
 * stands in its boxes to be copied by hand (spillshare.js only adds the buttons). */

import { html } from "../html.mjs";
import { link } from "../context.mjs";
import { icon } from "../icons.mjs";

/* The framed form. Its height is the framed page's measured height at its design
   width, with a small margin; the script below is what lets a host page fit the
   frame to the form at other widths. */
const EMBED_CODE = `<iframe src="https://badgerspill.org/embed" title="Submit a SPILL" style="width:100%;max-width:640px;height:710px;border:0" loading="lazy"></iframe>`;

/* The height script, the second half of the full code below, for the host page: it
   takes the framed page's height messages and no others — the message must come
   from Badger SPILL's own origin, from this frame, and carry a height inside the
   stated bounds. */
const HEIGHT_SCRIPT = `<script>
window.addEventListener("message", function (e) {
  if (e.origin !== "https://badgerspill.org") return;
  var f = document.querySelector('iframe[src^="https://badgerspill.org/embed"]');
  if (!f || e.source !== f.contentWindow) return;
  if (!e.data || e.data.type !== "spill:resize") return;
  var h = Number(e.data.height);
  if (!isFinite(h)) return;
  f.style.height = Math.min(2400, Math.max(420, Math.ceil(h))) + "px";
});
</script>`;

/* The full code, offered first: the framed form and the height script together, one
   block to copy and paste as a single unit. */
const FULL_CODE = `${EMBED_CODE}
${HEIGHT_SCRIPT}`;

const BUTTON_CODE = `<a href="https://badgerspill.org">Submit a SPILL</a>`;

const codeBox = (b, code, label) => html`<div class="share-code-box">
      <pre class="share-code"><code data-share-code>${code}</code></pre>
      <button type="button" class="btn" data-share-copy>${label}</button>
      <p class="share-copied" role="status" hidden>${b.copied}</p>
      ${b.copyFailed ? html`<p class="share-failed" role="status" hidden>${b.copyFailed}</p>` : ""}
    </div>`;

export default {
  type: "spillshare",
  label: "SPILL form for other websites",
  /* The three copy labels are required: each is the whole text of its copy button, so a
     block without one would draw a button with no accessible name (Q-1394). */
  fields: { title: "text!", body: "paragraphs", codeLead: "text", copyCode: "text!", plainLabel: "text", copyPlain: "text!", buttonLead: "text", copyButton: "text!", styledLead: "text", copied: "text", copyFailed: "text", primary: "link!" },
  data: [],
  styles: "spillshare.css",
  client: "spillshare.js",
  analytics: "page",
  loading: "lazy",
  render(b, ctx) {
    const body = b.body == null ? [] : [].concat(b.body);
    return html`<section class="spill-band spill-share" id="${b.anchor || b.id}" aria-labelledby="${b.id}-h" data-block="${b.id}"><div class="wrap"><div class="spill-card spill-share-card">
  <div class="spill-words">
    <details class="share-collapse">
    <summary><h2 id="${b.id}-h">${b.title}</h2>${icon("plus")}</summary>
    <div class="share-collapse-body">
    ${body.map((p) => html`<p>${p}</p>`)}
    ${b.codeLead ? html`<p>${b.codeLead}</p>` : ""}${codeBox(b, FULL_CODE, b.copyCode)}
    ${b.plainLabel ? html`<details class="share-more"><summary><span>${b.plainLabel}</span>${icon("plus")}</summary><div class="share-more-body">${codeBox(b, EMBED_CODE, b.copyPlain)}</div></details>` : ""}
    ${b.buttonLead ? html`<p>${b.buttonLead}</p>` : ""}${codeBox(b, BUTTON_CODE, b.copyButton)}
    ${b.styledLead ? html`<p>${b.styledLead}</p>` : ""}
    <div class="spill-actions">
      ${link(ctx, b.primary.href, b.primary.label, { class: "btn btn--big", icon: b.primary.icon || "out" })}
    </div>
    </div>
    </details>
  </div>
</div></div></section>`;
  },
};
