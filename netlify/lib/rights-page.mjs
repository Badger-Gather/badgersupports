/* The records-request page: drawn by the pages function for one unadvertised address and no
 * other (netlify/lib/pages.mjs). It is not a content page — it stands in no page list, menu,
 * sitemap or search index, and it is never cached: a draw depends on the visitor's own session
 * cookie, so the CDN holds nothing of it. The shell is the site's own (renderPage), the section
 * is the form pages' (the .form-page pattern: a headed panel, then the form in its bordered
 * fields), and every word is a text key.
 *
 * The page draws every state at once and src/client/rights.js shows the one the visitor has
 * reached: the email step; the request form, once the emailed link has verified the address;
 * the sent screen; the confirmed screen a correction's new-address link lands on; and the
 * expired-link screen. No state shows anything about any record — the script learns only which
 * state to show. */

import { serverContent } from "./content.mjs";
import { currentRevision } from "./published.mjs";
import { RIGHTS_PATH } from "./rights.mjs";
import { makeContext } from "../../src/render/context.mjs";
import { renderPage } from "../../src/render/layout.mjs";
import { html, attrs } from "../../src/render/html.mjs";
import { laySettings } from "../../src/shared/structure.mjs";

const headerPairs = (lines) => Object.fromEntries((lines || []).map((l) => { const i = l.indexOf(":"); return [l.slice(0, i).toLowerCase(), l.slice(i + 1).trim()]; }));

/* The API's own pages draw with the build's words and the published settings laid over the
 * build's site (router.mjs's renderContext); this page draws the same way. */
function renderContext(settings = null) {
  const c = serverContent();
  const site = settings ? laySettings(structuredClone(c.site), settings) : c.site;
  return makeContext({ site, media: c.media, builtPaths: c.builtPaths, routes: c.routes, data: { forms: c.forms, mood: c.mood }, text: c.text, prototype: c.prototype, assets: c.assets });
}

function body(ctx) {
  const t = ctx.t;
  const kindChoice = (kind) => html`<label class="choice"><input${attrs({
    type: "radio", name: "kind", value: kind, id: `rights-kind-${kind}`,
  })}><span>${t(`rights.form.kind.${kind}`)}</span></label>`;
  return html`<section class="form-page" aria-labelledby="rights-h" data-block="b-rights"><div class="wrap">
  <header class="form-head"><h1 id="rights-h">${t("rights.page.title")}</h1>
  <p data-rights-lede>${t("rights.start.intro")}</p>
  <p data-rights-lede-form hidden>${t("rights.form.intro")}</p></header>
  <form class="bss-form" method="post" novalidate data-rights-form>
  <div class="error-summary" tabindex="-1" data-rights-errors hidden>
    <h2>${t("form.errors.title")}</h2>
    <ul data-rights-error-list></ul>
  </div>
  <div data-rights-state="start">
    <p>${t("rights.start.body")}</p>
    <div class="field">
      <label for="rights-email">${t("rights.start.emailLabel")}</label>
      <input type="email" id="rights-email" name="email" autocomplete="email" required>
    </div>
    <div class="form-actions"><p class="form-status" role="status" aria-live="polite" data-rights-status></p><button type="submit" class="btn" data-rights-send>${t("rights.start.send")}</button></div>
  </div>
  <div data-rights-state="started" hidden>
    <p>${t("rights.start.done", { hours: 24 })}</p>
  </div>
  <div data-rights-state="form" hidden>
    <fieldset class="section">
      <legend><h2>${t("rights.form.title")}</h2></legend>
      <fieldset class="field">
        <legend class="q-label">${t("rights.form.kindLabel")}</legend>
        <div class="choices">${kindChoice("access")}${kindChoice("correction")}${kindChoice("deletion")}</div>
      </fieldset>
      <div class="field">
        <label for="rights-details">${t("rights.form.detailsLabel")} <span class="optional">${t("form.optional")}</span></label>
        <p class="field-help" id="rights-details-help">${t("rights.form.detailsHelp")}</p>
        <textarea id="rights-details" name="details" rows="5" maxlength="2000" aria-describedby="rights-details-help"></textarea>
      </div>
    </fieldset>
    <div class="form-actions"><p class="form-status" role="status" aria-live="polite" data-rights-status></p><button type="submit" class="btn" data-rights-send>${t("rights.form.submit")}</button></div>
  </div>
  <div data-rights-state="sent" hidden>
    <div class="section is-words">
      <h2>${t("rights.form.sentTitle")}</h2>
      <p>${t("rights.form.sentBody")}</p>
      <p data-rights-ref></p>
    </div>
    <div class="form-actions"><button type="button" class="btn" data-rights-close>${t("rights.form.close")}</button></div>
  </div>
  <div data-rights-state="swapped" hidden>
    <div class="section is-words">
      <h2>${t("rights.swap.doneTitle")}</h2>
      <p>${t("rights.swap.doneBody")}</p>
    </div>
  </div>
  <div data-rights-state="expired" hidden>
    <p>${t("rights.error.session")}</p>
    <p><a class="btn" href="${RIGHTS_PATH}/">${t("rights.start.send")}</a></p>
  </div>
  <noscript><p>${t("rights.nojs")}</p></noscript>
  </form>
</div></section>`;
}

export async function handleRightsPage(req) {
  const c = serverContent();
  let settings = null;
  try { settings = (await currentRevision())?.structure?.settings || null; } catch { /* the build's site stands */ }
  const ctx = renderContext(settings);
  const page = {
    id: "pg-rights", path: `${RIGHTS_PATH}/`,
    title: ctx.t("rights.page.title"), description: ctx.t("rights.page.description"),
    analytics: "none", noindex: true, blocks: [],
  };
  const text = String(renderPage(ctx, page, { body: body(ctx), clients: ["rights.js"] }));
  return new Response(req.method === "HEAD" ? null : text, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8", ...headerPairs(c.headers || []),
      "cache-control": "no-store", "netlify-cdn-cache-control": "no-store",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}
