/* The page shell: head, prototype notice, announcement, header and navigation, main, support
 * line, footer. Used by the build for every page and by the API for the pages it renders itself
 * (a no-JS form correction, a mood reply).
 *
 * Navigation works without JavaScript: sub-menus are <details>, and on a phone the whole menu is
 * a wrapped list until the script turns it into a Menu button. The inline script in <head> only
 * adds class="js" before first paint, so the phone menu never flashes open.
 */

import { html, raw, attrs, jsonIsland } from "./html.mjs";
import { BLOCKS, liveBlocks, refreshes, renderBlock } from "./registry.mjs";
import { spillLogo, SPILL_CLIENT } from "./spill.mjs";
import { icon } from "./icons.mjs";
import { openingPortraits } from "./team.mjs";
import { pressFan } from "./blocks/pagehead.mjs";
import { link } from "./context.mjs";
import { clientTable } from "../shared/text.mjs";
import { bareTitle, TITLE_JOIN, safetyExitHref } from "../shared/structure.mjs";

/* The page whose title puts the site's name first, and whose description is the site's search description. */
const HOME = "pg-home";

/* A page's title as drawn: its own words with the site's name added, first on the home page and last on every other,
   so a change of name reaches every title. A title that already carries the build's name or the current one (stored
   before titles were kept without it) carries it once. An empty title draws the name alone. */
export function pageTitle(page, site) {
  /* A page may carry its exact browser title (titleExact): the guide's title
     is finished copy, set by its brief, not composed from the site's name. */
  if (page.titleExact) return page.titleExact;
  const first = page.id === HOME;
  const own = bareTitle(page.title, [...new Set([site.built?.name, site.name])], { first });
  if (!own) return site.name;
  return first ? site.name + TITLE_JOIN + own : own + TITLE_JOIN + site.name;
}

/* The search description a page draws: the site's on the home page, the page's own on every other. */
export const pageDescription = (page, site) => (page.id === HOME ? site.description : page.description);

/* The one inline script. Its hash goes into the Content-Security-Policy (ops/build.mjs). A browser
   that was signed in as staff also gets staff-hint, so the staff page shows "Checking your sign-in"
   instead of a Sign in button that would vanish a moment later; staff-signin.js takes it off, and the
   timer does if staff-signin.js never runs (src/render/blocks/staff.mjs). In that browser it also takes
   code and state off the address and leaves the rest: Netlify puts the sign-in callback's query on
   the redirect that follows it (netlify/lib/staff.mjs), and a redirect cannot take it off again. On the
   resources page an address that carries a topic, search or filter adds res-pre, which reserves the chip
   row while resources.js loads (src/styles/blocks.css). */
export const INLINE_JS = "var d=document.documentElement;d.classList.add('js');if(/(?:^|; )bss_staff_hint=1(?:;|$)/.test(document.cookie)){d.classList.add('staff-hint');setTimeout(function(){d.classList.remove('staff-hint')},8000);var u=new URL(location.href),p=u.searchParams;if(p.has('code')&&p.has('state')){p.delete('code');p.delete('state');history.replaceState(history.state,'',u.href)}}var r=location.pathname;if((r==='/resources/'||r==='/resources')&&/[?&](?:topic|q|cost|where|how)=[^&]/.test(location.search))d.classList.add('res-pre');try{var a=JSON.parse(localStorage.getItem('bss-a11y-v1')||'null');if(a&&typeof a==='object'){if(a.text===125||a.text===150)d.dataset.a11yText=String(a.text);if(a.theme==='dark'||(a.theme==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches))d.classList.add('a11y-dark');if(a.contrast===true)d.classList.add('a11y-contrast');if(a.motion==='reduce')d.classList.add('a11y-motion');if(a.spacing===true)d.classList.add('a11y-spacing');if(a.underline===true)d.classList.add('a11y-underline');if(a.focus===true)d.classList.add('a11y-focus');}}catch(e){}";

/* Form pages stand outside the navigation's own paths, but each belongs to the section
   whose page sends visitors to it: the application forms to Get Involved, the email-list
   form to the Email List page. The map names the owning leaf's path, so a form page marks
   its section (a class, never aria-current — the leaf is not the current page). */
const SECTION_OWNER = {
  "/forms/volunteer-application/": "/join/get-involved/",
  "/forms/staff-application/": "/join/get-involved/",
  "/forms/email-list/": "/join/email-list/",
};

/* How a nav leaf stands to the page being drawn: "page" when the leaf is the page itself
   (the only case that earns aria-current), "section" when the page is nested under the
   leaf's path or is a form page the leaf's section owns, and null otherwise. */
function navStanding(ctx, item, currentPath) {
  const r = ctx.link(item.href);
  if (r.pending || r.external) return null;
  if (r.href === currentPath) return "page";
  const resolved = r.href.split(/[?#]/)[0];
  if (SECTION_OWNER[currentPath] === resolved) return "section";
  if (resolved.length > 1 && currentPath.startsWith(resolved)) return "section";
  return null;
}

function navItem(ctx, item, currentPath) {
  if (item.children) {
    /* A sub-menu whose child is the current page marks its summary too (WF89-68), so the
       header shows the visitor's section while the menu is closed. The leaf keeps the
       only aria-current; the parent's mark is a class, never a second current page. */
    const childCurrent = item.children.some((c) => navStanding(ctx, c, currentPath));
    return html`<li><details data-nav${childCurrent ? html` class="has-current"` : ""}><summary${childCurrent ? html` class="has-current"` : ""}><span class="nav-word" data-text="${item.label}">${item.label}</span></summary><ul class="sub">${item.children.map((c) => html`<li>${navLink(ctx, c, currentPath)}</li>`)}</ul></details></li>`;
  }
  return html`<li>${navLink(ctx, item, currentPath)}</li>`;
}

function navLink(ctx, item, currentPath) {
  const r = ctx.link(item.href);
  const standing = navStanding(ctx, item, currentPath);
  const current = standing === "page";
  const section = standing === "section";
  /* Search stands in the header as its magnifier, not its word: the
     word stays in the link, where the phone menu's list shows it and the icon steps aside
     (layout.css), and the link's name carries the word at every width. */
  if (item.id === "nav-search") {
    return html`<a${attrs({ class: section ? "nav-search has-current" : "nav-search", href: r.href, "aria-label": item.label, "aria-current": current ? "page" : null, "data-pending": r.pending ? "" : null })}>${icon("search", "nav-search-ic")}<span class="nav-search-word">${item.label}</span></a>`;
  }
  return html`<a${attrs({ class: section ? "has-current" : null, href: r.href, "aria-current": current ? "page" : null, "data-pending": r.pending ? "" : null })}><span class="nav-word" data-text="${item.label}">${item.label}</span></a>`;
}

function header(ctx, path) {
  const s = ctx.site;
  return html`<header class="site-header"><div class="wrap">
  <a class="brand" href="/"><img src="/assets/brand/bss-hand-red.png" width="301" height="440" alt=""><span>${ctx.t("header.wordmark")}</span><span class="sr-only"> ${ctx.t("header.homeSuffix")}</span></a>
  <button type="button" class="menu-toggle" aria-expanded="false" aria-controls="site-nav" data-menu-toggle>${ctx.t("header.menu")}</button>
  <nav class="nav" id="site-nav" aria-label="${ctx.t("header.navLabel")}"><ul>${s.nav.map((i) => navItem(ctx, i, path))}${s.headerAction ? html`<li class="nav-action-item">${link(ctx, s.headerAction.href, s.headerAction.label)}</li>` : ""}</ul></nav>
  ${s.headerAction ? html`<div class="header-action">${link(ctx, s.headerAction.href, s.headerAction.label, { class: "btn btn--quiet" })}</div>` : ""}
</div></header>`;
}

/* The Safety Exit floats at the bottom right of the screen on every page (moved out of the
   header to sit where SPILL and Connect put theirs):
   the same pill, the same destination, the same plain link for anyone without JavaScript.
   site.js gives a press its quick-leave behaviour. */
function safetyExit(ctx) {
  const s = ctx.site;
  return html`<a class="safety-exit" href="${safetyExitHref(s)}" data-safety-exit>${icon("out", "safety-exit-ic")}<span>${ctx.t("header.safetyExit")}</span></a>`;
}

/* The Accessibility settings panel: a dialog opened by the
   footer's Accessibility link and by the floating button at the bottom left of every page
   (the Safety Exit holds the bottom right). Choices apply at once, with no Save: the head
   script above lays the saved ones on before first paint, and src/client/accessibility.js
   keeps them, on this device only, under a versioned localStorage key. The statement page
   stays one press away inside the panel, beside the feedback address. Without JavaScript
   the footer's link still goes to the statement page, and the panel stays shut. */
function a11yPanel(ctx) {
  const email = ctx.site.footer.accessibilityEmail;
  return html`<dialog class="a11y-panel" data-a11y-panel data-analytics="off" aria-labelledby="a11y-panel-h">
  <div class="a11y-panel-head"><h2 id="a11y-panel-h">${ctx.t("a11y.title")}</h2><button type="button" class="a11y-close" data-a11y-close aria-label="${ctx.t("a11y.close")}">${icon("close", "a11y-close-ic")}</button></div>
  <p class="a11y-lead">${ctx.t("a11y.lead")}</p>
  <fieldset class="a11y-group"><legend>${ctx.t("a11y.textSize")}</legend>
    <div class="a11y-options"><label class="a11y-row"><input type="radio" name="a11y-text" value="100" data-a11y-text-size> ${ctx.t("a11y.sizeStandard")}</label>
    <label class="a11y-row"><input type="radio" name="a11y-text" value="125" data-a11y-text-size> ${ctx.t("a11y.sizeLarge")}</label>
    <label class="a11y-row"><input type="radio" name="a11y-text" value="150" data-a11y-text-size> ${ctx.t("a11y.sizeExtraLarge")}</label></div>
  </fieldset>
  <fieldset class="a11y-group"><legend>${ctx.t("a11y.theme")}</legend>
    <div class="a11y-options"><label class="a11y-row"><input type="radio" name="a11y-theme" value="system" data-a11y-theme> ${ctx.t("a11y.themeSystem")}</label>
    <label class="a11y-row"><input type="radio" name="a11y-theme" value="light" data-a11y-theme> ${ctx.t("a11y.themeLight")}</label>
    <label class="a11y-row"><input type="radio" name="a11y-theme" value="dark" data-a11y-theme> ${ctx.t("a11y.themeDark")}</label></div>
  </fieldset>
  <fieldset class="a11y-group"><legend>${ctx.t("a11y.motion")}</legend>
    <div class="a11y-options"><label class="a11y-row"><input type="radio" name="a11y-motion" value="system" data-a11y-motion> ${ctx.t("a11y.motionSystem")}</label>
    <label class="a11y-row"><input type="radio" name="a11y-motion" value="reduce" data-a11y-motion> ${ctx.t("a11y.motionReduce")}</label></div>
  </fieldset>
  <div class="a11y-switches">
    <label class="a11y-row a11y-switch"><input type="checkbox" role="switch" data-a11y-contrast> ${ctx.t("a11y.contrast")}</label>
    <label class="a11y-row a11y-switch"><input type="checkbox" role="switch" data-a11y-spacing> ${ctx.t("a11y.spacing")}</label>
    <label class="a11y-row a11y-switch"><input type="checkbox" role="switch" data-a11y-underline> ${ctx.t("a11y.underline")}</label>
    <label class="a11y-row a11y-switch"><input type="checkbox" role="switch" data-a11y-focus> ${ctx.t("a11y.focusStrong")}</label>
  </div>
  <p class="a11y-status" role="status" data-a11y-status></p>
  <div class="a11y-actions">
    <button type="button" class="btn btn--quiet" data-a11y-reset>${ctx.t("a11y.reset")}</button>
    ${link(ctx, "/operations/accessibility", ctx.t("a11y.statement"), { class: "btn btn--quiet" })}
    ${email ? link(ctx, `mailto:${email}`, ctx.t("a11y.feedback"), { class: "btn btn--quiet" }) : ""}
  </div>
  <p class="a11y-note">${ctx.t("a11y.savedNote")}</p>
</dialog>`;
}

/* The floating Accessibility button: fixed at the bottom left of every page (the Safety Exit
   holds the bottom right, and nothing else stands fixed at the bottom left), the person in a
   circle drawn in the site's own icon strokes. Its name is the panel's name. */
function a11yButton(ctx) {
  return html`<button type="button" class="a11y-fab" data-a11y-open aria-label="${ctx.t("a11y.title")}"><svg class="a11y-fab-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9.2"/><circle cx="12" cy="7.4" r="1.5" fill="currentColor" stroke="none"/><path d="M8.6 10.6c1.1.3 2.2.5 3.4.5s2.3-.2 3.4-.5"/><path d="M12 11.1v3.1"/><path d="M12 14.2l-1.9 3.4"/><path d="M12 14.2l1.9 3.4"/></svg></button>`;
}
function supportLine(ctx) {
  const sl = ctx.site.supportLine;
  if (!sl?.enabled) return "";
  // The phone numbers in the sentence become links; everything else stays text.
  let parts = [sl.text];
  for (const l of sl.links || []) {
    parts = parts.flatMap((p) => {
      if (typeof p !== "string") return [p];
      const i = p.indexOf(l.label);
      if (i < 0) return [p];
      return [p.slice(0, i), html`<a href="${l.href}">${l.label}</a>`, p.slice(i + l.label.length)];
    });
  }
  return html`<aside class="support-line" aria-label="${ctx.t("support.label")}"><div class="wrap"><img src="/assets/brand/bss-hand-cream.png" width="301" height="440" alt=""><p>${parts}</p></div></aside>`;
}

/* The footer's accessibility line: its words with the build's address (or the current one, if the words were saved
   with it) replaced by the current address, linked. Words that hold neither are drawn, and the address linked after. */
function accessibility(ctx) {
  const f = ctx.site.footer;
  const words = f.accessibility;
  const email = f.accessibilityEmail;
  if (!email) return words;
  const a = html`<a href="mailto:${email}">${email}</a>`;
  for (const was of new Set([ctx.site.built?.accessibilityEmail, email])) {
    const i = was ? words.indexOf(was) : -1;
    if (i >= 0) return [words.slice(0, i), a, words.slice(i + was.length)];
  }
  return [words, " ", a];
}

/* The footer's funding line: its words with the two names it carries linked — Badger Supports
   to its own home page, and the Associated Students of Madison to the small pop-up the script
   opens over the page (site.js), which holds the Students' logo. Without the script that link
   goes to the Students' own site, as it should. A name the words no longer carry is simply not
   linked, as the accessibility line above treats its address. */
function fundingLine(ctx) {
  const marks = [
    ["Associated Students of Madison", (label) => link(ctx, "https://asm.wisc.edu", label, { attrs: { "data-asm-open": "" } })],
    ["Badger Supports", (label) => link(ctx, "https://badgersupports.org", label)],
  ];
  let parts = [ctx.site.footer.funding];
  for (const [label, make] of marks) {
    parts = parts.flatMap((p) => {
      if (typeof p !== "string") return [p];
      const i = p.indexOf(label);
      if (i < 0) return [p];
      return [p.slice(0, i), make(label), p.slice(i + label.length)];
    });
  }
  return parts;
}

function footer(ctx) {
  const f = ctx.site.footer;
  return html`<footer class="site-footer"><div class="wrap">
  <div class="footer-top">
    <div class="footer-brand">
      <div class="footer-brand-mark">
      <img class="footer-lockup" src="/assets/brand/bss-lockup-white-redheart.png" width="700" height="415" alt="${ctx.site.name}">
      ${/* Scheme A: the social circles stand under the lockup, in the
           brand column they belong to; their "Badger Supports elsewhere" heading is
           dropped — the circles keep their own titles and screen-reader labels, and
           the heading's text key (footer.socialLabel) is retained in the registry. */
      html`<ul class="social">${f.social.map((l) => html`<li>${link(ctx, l.href, html`${icon(l.icon || "out", "social-ic")}<span class="sr-only">${l.label}</span>`, { class: "social-link", attrs: { title: l.label } })}</li>`)}</ul>`}
      </div>
      <div class="footer-brand-text">
      ${f.email ? html`<p class="footer-mail">${icon("mail", "footer-mail-ic")}<a href="${f.email.href}">${f.email.label}</a></p>` : ""}
      ${f.address ? html`<p class="footer-address">${link(ctx, "/directions/sac-mhh/", f.address)}</p>` : ""}
      <p class="footer-funding">${fundingLine(ctx)}</p>
      </div>
    </div>
    ${f.columns.map((c) => html`<div><p class="footer-col-title">${c.title}</p><ul>${c.links.map((l) => html`<li>${link(ctx, l.href, l.label)}</li>`)}</ul>${c.id === "f-contact" ? html`<p class="footer-access">${accessibility(ctx)}</p>${/* Scheme A: the Contact column is the one Contact group — the
           accessibility line and the SPILL chip stand in it, under its links, so the
           footer's two Contact headings merge into this column's one heading. The
           chip's words, link and styling are unchanged. */
      f.spill ? link(ctx, f.spill.href, html`${spillLogo("footer-spill-logo", "4.5rem")}<span>${f.spill.label}</span>`, { class: "footer-spill" }) : ""}` : ""}</div>`)}
  </div>
  ${/* Scheme A: one slim bar beneath the columns carries the legal
       list, the Staff sign-in, and the closing block — the Legal and Staff box and its
       heading are gone (the footer.legalLabel key is retained in the registry). The
       closing block keeps its one-line form: the version stands
       first as a <details> disclosure on the site's native pattern (versioning
       convention, 28 Nov 2026; the commit shows only inside it), and the copyright
       line stands beside it on the same line, in Badger Gather's name. The words are the footer.version, footer.commit and
       footer.copyright text keys; the build fills their values from its stamp
       (ops/build-info.mjs). A render with no build behind it, or no version to
       show, draws no version line. */
  html`<div class="footer-bar">
    <ul class="legal-list">${f.legal.map((l) => html`<li>${l.href.replace(/\/?$/, "") === "/operations/accessibility" ? link(ctx, l.href, l.label, { attrs: { "data-a11y-open": "" } }) : link(ctx, l.href, l.label)}</li>`)}${f.staffSignIn ? html`<li class="staff-link">${link(ctx, f.staffSignIn.href, html`<span class="staff-circle">${icon("account", "staff-ic")}</span><span>${f.staffSignIn.label}</span>`, { class: "staff-in", attrs: { "data-signin-open": "" } })}</li>` : ""}</ul>
    <div class="footer-close">${ctx.buildInfo?.version ? html`<details class="footer-version"><summary><span>${ctx.t("footer.version", { version: ctx.buildInfo.version })}</span>${icon("plus", "footer-version-ic")}</summary><p class="footer-commit">${ctx.t("footer.commit", { commit: ctx.buildInfo.commit })}</p></details>` : ""}<span class="footer-copy-group"><img class="footer-gather-mark" src="/assets/brand/badger-gather-reversed.svg" alt="" width="21" height="36"><p class="footer-copy">${ctx.t("footer.copyright")}</p></span></div>
  </div>`}
</div></footer>`;
}

/* The Director Sign-In pop-up: Badger SPILL's solo sign-in card
   translated — a narrow centred card, a brand band with soft bubbles holding the lockup, a
   wave at the band's foot, a centred body, and a hard offset shadow. The band is the brand's
   red and the lockup on it is the white one with the brand red heart in the palm
   (bss-lockup-white-redheart.png; the all-white asset loses the heart),
   as the variant was mocked (an earlier cut inverted the pair — red lockup on a cream band — and is superseded);
   the wave at the band's foot is the pop-up's own: one smooth curve drawn twice — the body's
   paper in front, the band's lighter red as a fringe on the same line just above it (the borrowed SPILL wave's two mismatched curves left the fringe showing as
   separate flat lens shapes, and is superseded).
   Opening the pop-up starts the move to Connect on its own (site.js): the pop-up is the
   signing-in state, not another button — its one link is there if that move stalls: it points
   at the staff page in the markup, and site.js upgrades it to the button's own address when it
   wires the pop-up, so no page carries the API's address as a link. Its words are the staff
   page's words. Without JavaScript
   the footer's link still goes to the staff page, whose own button signs in as it always has. */
function signinPop(ctx) {
  const f = ctx.site.footer;
  if (!f.staffSignIn) return "";
  return html`<dialog class="signin-pop" data-signin-pop data-analytics="off" aria-labelledby="signin-pop-h"><div class="signin-pop-band"><span class="signin-pop-dots" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span><img class="signin-pop-lockup" src="/assets/brand/bss-lockup-white-redheart.png" width="700" height="415" alt=""><button type="button" class="signin-pop-close" data-signin-close aria-label="${ctx.t("staff.popClose")}">${icon("close", "signin-pop-close-ic")}</button><svg class="signin-pop-wave" viewBox="0 0 400 40" preserveAspectRatio="none" aria-hidden="true" focusable="false"><path class="signin-pop-wave-back" d="M0 17C33 17 67 8 100 8C133 8 167 22 200 22C233 22 267 9 300 9C333 9 367 16 400 16L400 40L0 40Z"/><path class="signin-pop-wave-fill" d="M0 22C33 22 67 13 100 13C133 13 167 27 200 27C233 27 267 14 300 14C333 14 367 21 400 21L400 40L0 40Z"/></svg></div><div class="signin-pop-body"><h2 id="signin-pop-h">${ctx.t("staff.popTitle")}</h2><p class="signin-pop-line">${ctx.t("staff.popLine")}</p><p class="signin-pop-status" role="status"><svg class="signin-pop-spin" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle class="signin-pop-spin-track" cx="12" cy="12" r="9"></circle><path class="signin-pop-spin-arc" d="M21 12a9 9 0 0 0-9-9"></path></svg>${ctx.t("staff.checking")}</p><p class="signin-pop-retry"><a class="btn" href="/staff/">${ctx.t("staff.popGo")}</a></p></div></dialog>`;
}

/* The Alumni pop-up: pressing an Alumni link anywhere on the site opens this invite over
   the page the visitor is on (site.js), and closing it completes the press — the visitor
   lands on the Alumni page they pressed for. Its words are the Email List page's own: its
   title, its opening line and its button, which goes straight to the email list form. It is
   never a modal (the development notice is the model): nothing traps focus, and the Safety
   Exit pill stays pressable while it is up. Without JavaScript the Alumni links go to the
   Alumni page as they always have. */
function alumniPop(ctx) {
  return html`<dialog class="alumni-pop" data-alumni-pop data-analytics="off" aria-labelledby="alumni-pop-h"><div class="alumni-pop-head"><h2 id="alumni-pop-h">${ctx.t("alumniPop.title")}</h2><button type="button" class="btn btn--quiet" data-alumni-close>${ctx.t("alumniPop.close")}</button></div><p>${ctx.t("alumniPop.line")}</p><div class="alumni-pop-actions">${link(ctx, "/forms/email-list/", ctx.t("alumniPop.cta"), { class: "btn btn--big", icon: "mail", attrs: { "data-alumni-cta": "" } })}</div></dialog>`;
}

/* The Associated Students of Madison pop-up: pressing the Students' name in the footer's
   funding line opens this small card over the page (site.js) — the Students' logo, at a
   readable size on the cream it needs for its black letters, and the logo itself links on
   to the Students' own site (the logo stands in this pop-up, never in
   the footer itself). Without JavaScript the funding line's link goes to that site
   directly, as it should. */
function asmPop(ctx) {
  return html`<dialog class="asm-pop" data-asm-pop data-analytics="off" aria-labelledby="asm-pop-h"><div class="asm-pop-head"><h2 id="asm-pop-h">${ctx.t("footer.asmTitle")}</h2><button type="button" class="btn btn--quiet" data-asm-close>${ctx.t("footer.asmClose")}</button></div><p class="asm-pop-logo">${link(ctx, "https://asm.wisc.edu", html`<img src="/assets/brand/asm-logo.png" width="997" height="226" alt="${ctx.t("footer.asmLogoAlt")}">`)}</p></dialog>`;
}

function protoNotice(ctx) {
  if (!ctx.prototype) return "";
  return html`<div class="proto" role="note"><strong>${ctx.t("proto.title")}</strong> ${ctx.t("proto.body")}</div>`;
}

/* An opening that asks for its directory's card (pagehead `side: "directory"`) is handed the
   directory's own title and its first group's places, read from the page's directory block as
   it stands in this render — the build's content, or the saved words laid over it — so the card
   in the band always matches the directory below it and is never a second copy to keep. An
   opening whose page has no directory with places keeps no card. */
function withDirectoryCards(blocks) {
  if (!blocks.some((b) => b.type === "pagehead" && b.side === "directory")) return blocks;
  const dir = blocks.find((b) => b.type === "directory");
  const items = (dir?.groups?.[0]?.items || []).map((it) => ({ name: it.name, href: it.href, address: it.address }));
  if (!items.length) return blocks;
  return blocks.map((b) => (b.type === "pagehead" && b.side === "directory" ? { ...b, sideTitle: dir.title, sideItems: items } : b));
}

/* page: the page JSON. body: optional pre-rendered main content (API pages), with the browser
   modules it needs in `clients`. */
export function renderPage(ctx, page, { body = null, status = null, clients: extra = [] } = {}) {
  const live = body ? [] : liveBlocks(page, ctx.today, ctx.now);
  const directed = withDirectoryCards(live);
  // A pagehead that fans its page's press cards is handed them here, drawn from the page's own
  // card lists: the layout is the one place that sees the whole page at once.
  const blocks = directed.map((b) => (b.type === "pagehead" && b.side === "press" ? { ...b, sideItems: pressFan(directed) } : b));
  const top = blocks.filter((b) => BLOCKS[b.type].placement === "top");
  const pops = blocks.filter((b) => BLOCKS[b.type].placement === "popup");
  const main = blocks.filter((b) => BLOCKS[b.type].placement !== "top" && BLOCKS[b.type].placement !== "popup");
  // A page built from Connect's events with a block that can show them again asks for them between
  // publishes; schedule.js does the asking (netlify/lib/live-events.mjs answers). A draw that knows
  // its own time stamps it into the page (data-drawn, on the body below), so schedule.js can tell a
  // just-drawn page — whose blocks already stand on Connect's list as of the draw — from a long-held
  // one, and skip the duplicate ask at load. A build has no draw time to stamp (ctx.now is null
  // there), so a build-written page carries no stamp and asks as it always has.
  const eventClock = blocks.some(refreshes);
  const refreshing = ctx.liveEvents && eventClock;
  // analytics.js rides on every page: it is the only script that may load Google's tag, and it
  // decides from the page's own label whether this page is measured at all (docs/ANALYTICS.md).
  const clients = [...new Set(["analytics.js", ...blocks.flatMap((b) => [].concat(BLOCKS[b.type].client || [])), ...(eventClock ? ["schedule.js"] : []), ...extra, ...(ctx.site.footer.spill ? [SPILL_CLIENT] : [])])];
  const a = ctx.assets;
  /* A block may name a vendored library (its `vendor` list — the bus map's Leaflet): the
     library's own stylesheet loads with the page, after the site's, from the build's
     hash-named copy. Its script is the block script's to load, from the address the
     block itself stamps into the page. */
  const vendorCss = [...new Set(blocks.flatMap((b) => [].concat(BLOCKS[b.type].vendor || [])))].map((name) => a.vendor?.[name]?.css).filter(Boolean);
  /* The page's own block stylesheets, in the library's order — the order the build
     used to concatenate them into the one file — between the shared core and the
     tail, so the cascade is unchanged and a page loads only its blocks' styles. */
  const pageStyles = new Set(blocks.map((b) => BLOCKS[b.type].styles).filter(Boolean));
  const blockCss = [...new Set(Object.values(BLOCKS).map((b) => b.styles).filter(Boolean))]
    .filter((s) => pageStyles.has(s)).map((s) => a.cssBlocks?.[s]).filter(Boolean);
  /* The search page preloads the slim search index, so first results can render
     from it while the full index is still on its way (src/client/search.js). */
  const searchPreload = blocks.some((b) => b.type === "sitesearch") ? html`<link rel="preload" as="fetch" href="/search-index-slim.json" crossorigin>` : "";
  /* A page may name its own canonical address (page.canonical): the guide's
     approved production host is public.badgersupports.org, whatever host
     the rest of the build defaults to. */
  const canonical = page.canonical || ctx.site.origin + page.path;
  const title = pageTitle(page, ctx.site);
  const description = pageDescription(page, ctx.site);
  const shareImage = page.noindex ? null : ctx.site.origin + "/assets/brand/bss-lockup-red.png";
  const preload = page.preloadImage ? html`<link rel="preload" as="image" href="${page.preloadImage.href}" imagesrcset="${page.preloadImage.srcset}" imagesizes="${page.preloadImage.sizes}" type="${page.preloadImage.type}" fetchpriority="high">` : "";
  const portraits = page.id === "pg-about-team" ? openingPortraits(ctx, [...top, ...main]) : [];
  return html`<!doctype html>
<html lang="${ctx.site.lang}" data-palette="e">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
${description ? html`<meta name="description" content="${description}">` : ""}
${page.noindex || ctx.prototype ? html`<meta name="robots" content="noindex">` : ""}
<link rel="canonical" href="${canonical}">
<meta property="og:title" content="${title}">
${description ? html`<meta property="og:description" content="${description}">` : ""}
<meta property="og:url" content="${canonical}">
<meta property="og:type" content="website">
${shareImage ? html`<meta property="og:image" content="${shareImage}">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="700">
<meta property="og:image:height" content="414">
<meta property="og:image:alt" content="${ctx.site.name}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${title}">
${description ? html`<meta name="twitter:description" content="${description}">` : ""}
<meta name="twitter:image" content="${shareImage}">
<meta name="twitter:image:alt" content="${ctx.site.name}">` : ""}
<meta name="theme-color" content="#B60000">
<link rel="icon" href="/assets/brand/bss-hex.svg" type="image/svg+xml">
<link rel="icon" href="/assets/brand/favicon-64.png" type="image/png" sizes="64x64">
<link rel="apple-touch-icon" href="/assets/brand/apple-touch-icon.png">
<link rel="preload" href="/assets/fonts/montserrat-400.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/assets/fonts/montserrat-600.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/assets/fonts/montserrat-700.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/assets/fonts/montserrat-800.woff2" as="font" type="font/woff2" crossorigin>
${preload}
${portraits.map(photo => html`<link${attrs({ rel: "preload", as: "image", href: photo.href, imagesrcset: photo.srcset || null, imagesizes: photo.sizes || null, media: photo.media })}>`)}
${searchPreload}
<link rel="stylesheet" href="${a.css}">
${blockCss.map((href) => html`<link rel="stylesheet" href="${href}">`)}
${a.cssTail ? html`<link rel="stylesheet" href="${a.cssTail}">` : ""}
${vendorCss.map((href) => html`<link rel="stylesheet" href="${href}">`)}
<script>${raw(INLINE_JS)}</script>
<script type="module" src="${a.js["site.js"]}"></script>
${clients.map((c) => html`<script type="module" src="${a.js[c]}"></script>`)}
${Object.keys(clientTable(ctx.t.table, ["email.js", "accessibility.js", ...clients])).length ? jsonIsland("bss-text", clientTable(ctx.t.table, ["email.js", "accessibility.js", ...clients])) : ""}
${a.ga ? jsonIsland("bss-analytics", a.ga) : ""}
</head>
<body${attrs({ "data-page": page.id, "data-analytics": page.analytics || "public", "data-status": status, "data-refresh": refreshing ? "events" : null, "data-drawn": refreshing && Number.isFinite(ctx.now) ? ctx.now : null })}>
<a class="skip" href="#main">${ctx.t("page.skip")}</a>
${protoNotice(ctx)}
${top.map((b) => renderBlock(b, ctx))}
${header(ctx, page.path)}
<main${attrs({ id: "main", tabindex: "-1", "data-program": page.program })}>
${body ?? main.map((b) => renderBlock(b, ctx))}
</main>
${supportLine(ctx)}
${footer(ctx)}
${signinPop(ctx)}
${alumniPop(ctx)}
${asmPop(ctx)}
${pops.map((b) => renderBlock(b, ctx))}
${a11yPanel(ctx)}
${a11yButton(ctx)}
${safetyExit(ctx)}
</body>
</html>
`;
}
