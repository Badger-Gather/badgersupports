/* The five approved form illustrations (design package, 1 Jan 2027), drawn as inline SVG so a
   form's stage needs no extra request. The lockup inside each is the site's own brand asset.
   Decorative only: every drawing is aria-hidden, and the stage's words carry the meaning. */

import { html } from "./html.mjs";


const envelope = () => html`<svg class="art" aria-hidden="true" viewBox="0 0 260 208"><g transform="rotate(-8 130 100)"><path fill="#970606" d="M38 85L127 16Q132 12 138 16L224 85V183H38Z"/><rect x="58" y="35" width="146" height="119" rx="5" fill="white"/><image href="/assets/brand/bss-lockup-red.png" x="72" y="43" width="116" height="40.599999999999994"/><path d="M80 92h102M80 104h74" stroke="#e6b9b3" stroke-width="5" stroke-linecap="round"/><path fill="#ce4541" d="M38 84l93 54 93-54v94q0 6-6 6H44q-6 0-6-6Z"/><path fill="#b60000" d="M39 181l86-60q6-4 12 0l86 60q-1 4-7 4H45q-5 0-6-4"/></g><path d="M208 35l12 -18m-3 29 22 -8m-21 22 17 4" stroke="currentColor" stroke-width="4" fill="none" stroke-linecap="round"/></svg>`;

const postcard = (word) => html`<svg class="art" aria-hidden="true" viewBox="0 0 260 208"><g transform="rotate(8 130 100)"><rect x="22" y="34" width="216" height="140" rx="5" fill="white"/><rect x="30" y="42" width="200" height="124" fill="none" stroke="#c32b2b" stroke-width="4" stroke-dasharray="11 6"/><path stroke="#e4baba" d="M136 55v97"/><path fill="#fadfda" stroke="#b60000" stroke-dasharray="2 3" stroke-width="2" d="M179 54h37v45h-37Z"/><image href="/assets/brand/bss-lockup-red.png" x="186" y="59" width="23" height="33.58"/><path d="M151 117h64m-64 13h64m-64 13h48" stroke="#ba9c97" stroke-width="3"/><path d="M45 90L86 71l42 19-42 18z" fill="#920000"/><path d="M62 101v14q24 13 48 0v-14l-24 11Z" fill="#b60000"/><path d="M50 91v26" stroke="#b60000" stroke-width="3"/><circle cx="50" cy="118" r="3" fill="#b60000"/><text x="86" y="144" fill="#920000" font-size="15" font-weight="800" text-anchor="middle">${word}</text></g></svg>`;

const bubbles = () => html`<svg class="art" aria-hidden="true" viewBox="0 0 260 208"><g transform="rotate(-7 92 85)"><rect x="24" y="26" width="151" height="103" rx="29" fill="#4f4f7d"/><path fill="#4f4f7d" d="M50 120l-7 35 50-36"/><path d="M65 65v7m46-7v7M68 87q20 22 40 0" stroke="white" stroke-width="7" fill="none" stroke-linecap="round"/></g><g transform="rotate(7 169 130)" fill="white"><rect x="113" y="91" width="125" height="77" rx="24"/><path d="M180 160l42 24-7-34"/><path d="M150 130h.1m24 0h.1m24 0h.1" stroke="#4f4f7d" stroke-width="13" stroke-linecap="round"/></g><path d="M208 35l12 -18m-3 29 22 -8m-21 22 17 4" stroke="currentColor" stroke-width="4" fill="none" stroke-linecap="round"/></svg>`;

const shirt = (word) => html`<svg class="art" aria-hidden="true" viewBox="0 0 260 208"><g transform="rotate(-8 130 100)"><path fill="#b60000" d="M101 21Q129 48 159 21L202 34l43 49-35 30-23-23v97H73V90l-23 23-35-30 43-49z"/><path d="M101 21q28 47 58 0M76 177h108M23 77l35 29m144 0 35-29" stroke="#d95959" stroke-width="4" fill="none"/><image href="/assets/brand/bss-lockup-red.png" x="83" y="71" width="94" height="32.9"/><text x="130" y="118" font-size="11" letter-spacing="1" font-weight="800" fill="white" text-anchor="middle">${word}</text></g></svg>`;

const badge = (word) => html`<svg class="art" aria-hidden="true" viewBox="0 0 260 208"><g transform="rotate(7 130 100)"><path d="M45 -135L130 55 215-135" stroke="#b60000" stroke-width="19" fill="none"/><rect x="51" y="44" width="158" height="142" rx="12" fill="white"/><path fill="#b60000" d="M51 141h158v33q0 12-12 12H63q-12 0-12-12Z"/><rect x="111" y="54" width="38" height="7" rx="3" fill="#e7c1ba"/><rect x="124" y="34" width="12" height="25" rx="5" fill="#757575"/><image href="/assets/brand/bss-lockup-red.png" x="66" y="80" width="128" height="44.8"/><text x="130" y="171" fill="white" font-size="21" font-weight="800" letter-spacing="4" text-anchor="middle">${word}</text></g></svg>`;


const FORM_ART = { envelope, postcard, bubbles, shirt, badge };

/* The drawing for an art name, or nothing when the name is not one of the five. `word` is the
   lettering the artwork carries (a postcard's ALUMNI, a badge's STAFF): it is the form's own
   word, held in its definition's hero entry, never in this code. */
export function formArt(name, word = "") {
  return Object.hasOwn(FORM_ART, name) ? FORM_ART[name](word) : "";
}

/* Whether an art name is one of the five drawings. */
export function hasFormArt(name) {
  return Object.hasOwn(FORM_ART, name);
}
