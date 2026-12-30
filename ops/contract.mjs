import { isDirect } from "./direct.mjs";
/* The Connect editor contract: what the editor in Badger Supports Connect has to offer so that
 * every word, block, room and form on this site can be changed there. Generated from the code that
 * enforces it — the block declarations, the room rules, the form question types and the text
 * registry — so it cannot drift from what the build accepts.
 *
 *   node ops/contract.mjs           # writes docs/CONNECT-EDITOR-CONTRACT.md
 *   node ops/contract.mjs --check   # fails if the file is not what the code says (ops/check.mjs)
 */

import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import { BLOCKS } from "../src/render/registry.mjs";
import { QUESTION_TYPES, FORM_SCHEMA } from "../src/shared/forms.mjs";
import { PLACE_SCHEMA } from "../src/render/places.mjs";
import { TEAM_SCHEMA, TEAM_PATH, GROUPS } from "../src/render/team.mjs";
import { placeholders } from "../src/shared/text.mjs";
import { ICONS } from "../src/render/icons.mjs";
import { PHOTO_HOSTS } from "../src/render/media.mjs";

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const FILE = path.join(ROOT, "docs", "CONNECT-EDITOR-CONTRACT.md");

const FIELD_TYPES = {
  text: "one line of text",
  paragraphs: "one or more paragraphs",
  list: "a short list of words",
  link: "a label and an address (a page on this site, Connect, or another site), and an optional icon",
  "link[]": "several links, in order",
  schedule: "the resolved state of each schedule category on the guide: feed (read the published projection), break with its restart date, or unavailable",
  sections: "the guide's sections, each with its anchor, its heading, its paragraphs and bullets in the copy's marks, and an optional insert (schedule or recruiting) drawn from current records",
  "media[]": "photos, in order: each a library photo or a pasted link (see Photos)",
  "resource[]": "resource cards to show, in order: each a resource's `id` and the `topic` label the page's list gives it",
  termlist: "rows of a term and its text (and, for topics, an optional link)",
  rows: "doors, each with an id, a title, an icon, optional text, an optional form whose open/closed switch they show, and one link (one door may be marked primary); a door may carry more: a panel under the doors with an anchor, an optional photo, a title, a lead line, lists (each with a label, numbered or ticked, and its items), a closing line and one link",
  circles: "up to three photo circles, each with a photo (a library photo or a pasted link), a label, an address and an icon",
  droplinks: "for a program, the page its Drop in button opens (otherwise it opens the room's directions)",
  embed: "an Instagram reel or post: its address, a title for screen readers, and an optional caption; it loads only when someone presses Play",
  workshops: "workshops, each with an id, a tab name, a title, what the full workshop covers, an optional link, an optional stable workshop request topic id for the shared primary action, and one activity: a network map (two to four circles, each with ways and examples), bingo (nine squares and a line message), a choice (a scenario, a question, and options each with a verdict), flip cards (terms and meanings, and a note), or situations (a prompt, two to five situations each with a question and options with a verdict and reason, exactly one marked clear, and a note)",
  cards: "cards, each with an id, a title, short lines shown in bold (a time, a slogan), one quieter line of text, an optional photo (a library photo or a pasted link), an optional icon shown when there is no photo, an optional program whose colour the card wears (peer, craft, workshops or other), and an optional link",
  directory: "groups in order, each with an id, a heading, an optional second line and its places: each a name, an optional address and an optional link",
  words: "words, in order: each its text, or its `text` with a `size` (1 small, 2 medium, 3 large) and/or a `quote` (an example of how a student might put the topic, shown under the words when the word is picked)",
  ribbonmeanings: "reference groups keyed by ribbon color or pattern; each has a title, a list of associated causes, optional note, and source references retained as metadata rather than public links. A card’s explicit color chooses its group; plain saved text never inherits a group from its position",
  qa: "questions with an id, the question, one or more answer paragraphs and optional answer links (label, href, icon)",
  qagroups: "optional display groups (id, title, questionIds); each existing question appears exactly once without moving its source or edit paths",
  visitlist: "a label and items of term/text with optional href; ordered chooses a native numbered list without moving item paths",
  points: "short statements, each its `text` and an optional `icon` (see Icons)",
  place: "one published room (content/places)",
  source: "a named data source (events, wall notes, team, resources)",
  resourcetopics: "topics, in order: each an `id` (the address word, `?topic=`), a `label`, one of Connect's sixteen resource categories (`category`), and optional old address words (`aliases`) that open it; a topic no resource carries is not shown",
  teamgroups: "the groups to show, in order: each a group (`directors`, `associate-directors`, `staff`, `volunteers` or `advisors`) and, if it needs one, the heading over it",
  person: "one public profile from Connect, by its address name (`slug`)",
  eventquery: "which events to list: source, program, how many",
  series: "a page's own events, by the id of a series in content/connect-feed.json (`dogs-on-call`, `housing-hub`): Connect's events whose titles carry that series' words; it wins over `program`",
  spill: "Badger SPILL beside its logo: a short line (`title`), an optional second line (`text`), and one link (`label` and `href`, to badgerspill.org)",
  number: "a whole number",
  boolean: "on or off",
  choice: "one of the listed values",
  date: "a calendar date",
};
const fieldType = (spec) => {
  const base = spec.replace(/!$/, "");
  if (base.startsWith("choice:")) return `one of ${base.slice(7).split("|").map((v) => `\`${v}\``).join(", ")}`;
  return FIELD_TYPES[base] || base;
};
const cell = (s) => String(s).replace(/\|/g, "\\|").replace(/\n/g, " ");

export function contract() {
  const registry = JSON.parse(fs.readFileSync(path.join(ROOT, "content/text.json"), "utf8"));
  const out = [];
  const w = (s = "") => out.push(s);
  w("# Connect editor contract");
  w();
  w("Generated by `node ops/contract.mjs` from the code the build enforces. Do not edit by hand: `node ops/check.mjs`");
  w("fails when this file and the code disagree. The Exchange request `PUBLIC-SITE-EDITOR-2026-10-20` asks Connect");
  w("for an editor that offers everything below; until it exists, the same records are edited as files in `content/`.");
  w();
  w("Every edit is published as a new version. The build checks a version before anything is published and refuses");
  w("it with the reasons listed, so an editor can show the same reasons before a director presses Publish.");
  w();
  w("## Pages (`bss.page/1`, `content/pages/`)");
  w();
  w("| Field | What it holds |");
  w("|---|---|");
  for (const [f, d] of [
    ["id", "permanent, `pg-…`; never reused"],
    ["path", "the address, starting and ending with `/`"],
    ["aliases", "old addresses that should 301 to this page"],
    ["title, description", "the browser tab and search result. The title is the page's own words: the site's name is added when the page is drawn, first on the home page and last on every other. The home page draws the site's search description, not one of its own"],
    ["analytics", "`public` or `none` (docs/ANALYTICS.md)"],
    ["noindex", "keep this page out of search engines"],
    ["program", "the colour the page wears: `peer` (green), `craft` (purple) or `workshops` (blue); left out, brand red. The header, footer and announcements stay red on every page"],
    ["blocks", "the page's blocks, in order; each has a permanent `b-…` id, a type below, `enabled`, and optional `startsOn` / `endsOn`"],
  ]) w(`| \`${f}\` | ${cell(d)} |`);
  w();
  w("## Blocks");
  w();
  w("Every block can be turned off with `enabled: false`, and dated with `startsOn` / `endsOn` (`YYYY-MM-DD`, both optional): it shows from the first day to the last, both included, Chicago time. A date takes effect when the site is built, so a block ending on the 10th shows until the next publish after it.");
  w("Required fields are marked **required**.");
  w();
  for (const b of Object.values(BLOCKS)) {
    w(`### ${b.label} — \`${b.type}\``);
    w();
    w(`Reads: ${b.data.length ? b.data.map((d) => `\`${d}\``).join(", ") : "nothing but its own fields"} · analytics: \`${b.analytics}\` · photos load ${b.loading}${b.client ? ` · browser ${[].concat(b.client).length > 1 ? "modules" : "module"} ${[].concat(b.client).map((c) => `\`${c}\``).join(", ")}` : ""}`);
    w();
    w("| Field | Type | |");
    w("|---|---|---|");
    for (const [name, spec] of Object.entries(b.fields)) w(`| \`${name}\` | ${cell(fieldType(spec))} | ${spec.endsWith("!") ? "**required**" : ""} |`);
    w();
  }
  w("## Icons");
  w();
  w("Wherever a field takes an icon, it is one of these, each with its own small move when its link is pointed at or");
  w(`pressed: ${ICONS.map((i) => `\`${i}\``).join(", ")}. The build refuses any other name.`);
  w();
  w("## Photos");
  w();
  w("Every photo slot — a block's photos, a hero circle, a room, a direction step, an event — takes one of three things:");
  w();
  w("| Form | Example | What happens |");
  w("|---|---|---|");
  w("| a library id | `\"m-people-welcome\"` | the photo in `media/manifest.json`, with its own description and focal point |");
  w("| a link | `\"https://…/photo.jpg\"` | the build fetches the photo once and serves it from this site, never from the link |");
  w("| a link with details | `{ \"link\": \"https://…\", \"alt\": \"…\", \"focal\": [50, 30] }` | the same, with a description and the point (percent across, percent down) to keep in view when it is cropped |");
  w();
  w("A link must start with `https://`. A Google Drive file link works when the file is shared as *Anyone with the link*;");
  w("a Drive folder link is refused. The build refuses a link that does not answer with a photo, and names it. A linked");
  w("photo with no description is read aloud as the text key `media.linkAlt`.");
  w();
  w("The published site fetches a link only from these hosts and their subdomains:");
  w(`${PHOTO_HOSTS.map((h) => `\`${h}\``).join(", ")}.`);
  w("A link anywhere else, or one that redirects anywhere else, stops the build. An editor should refuse it when it is pasted.");
  w();
  w(`## Rooms and directions (\`${PLACE_SCHEMA}\`, \`content/places/\`)`);
  w();
  w("Adding a room is adding a record. A published room gets its own page at `/directions/<id>/`, appears on");
  w("`/directions/`, and every event held there links to it. A draft (`published: false`) gets no page and no link.");
  w("A room's words (`name`, `short`, `building`, `where`, `address`, `note`) and each step's text and photo are also changed");
  w("live on this site's staff page, by someone with `site.publish`; what is saved there is drawn over the record. The rest");
  w("of a room stays a change in its record.");
  w();
  w("| Field | What it holds |");
  w("|---|---|");
  for (const [f, d] of [
    ["id", "permanent; a–z, 0–9 and single hyphens; also the page address"],
    ["published", "on: the room has a page and events link to it"],
    ["name", "**required** — the room, as its page's heading"],
    ["short", "how event lists name it (defaults to name)"],
    ["building, where", "the building, and the floor or room number"],
    ["address", "**required to publish** — the street address; the map button opens it"],
    ["links", "extra links, such as the building's hours"],
    ["photo", "an optional photo of the room (a library photo or a pasted link)"],
    ["steps", "optional — each has a permanent `s-…` id, its text, and an optional photo (a library photo or a pasted link); a room with none shows its address and map button only"],
    ["arrivePhoto", "an optional photo under the last line of the steps, of what a visitor sees on arriving"],
    ["note", "one closing line"],
    ["aliases", "old addresses that should 301 to this room's page"],
  ]) w(`| \`${f}\` | ${cell(d)} |`);
  w();
  w(`## Team (Connect's public profiles, \`${TEAM_SCHEMA}\`)`);
  w();
  w("The team is not edited here. Each member writes their own profile in their Connect account; it is public unless they");
  w(`turn it off. Connect exports the public ones and the build gives each a card on \`${TEAM_PATH}\` and a page of its own`);
  w(`at \`${TEAM_PATH}<slug>/\`. A page only says which groups the Team block shows, in what order, and what to call them.`);
  w("A profile that is not public gets no card and no page. The old addresses under each group 301 to the team page.");
  w();
  w("| Field | What it holds |");
  w("|---|---|");
  for (const [f, d] of [
    ["id", "Connect's opaque id for the profile; never shown"],
    ["slug", "permanent; a–z, 0–9 and single hyphens; the page address"],
    ["published", "on: the member chose a public profile"],
    ["name", "optional — as the member wants it shown; with none, the profile still stands"],
    ["pronouns", "optional"],
    ["classYear", "optional; a student's class year"],
    ["title", "optional — the full title, on the card and the page"],
    ["role", "optional — Connect's role word"],
    ["group", `**required** — one of ${GROUPS.map((g) => `\`${g}\``).join(", ")}`],
    ["order", "the order within the group"],
    ["bio", "paragraphs the member wrote"],
    ["photo", "a photo the member uploaded to Connect; with none, the card shows their initials"],
    ["contact", "only if the member chose to publish one: a badgersupports.org address"],
    ["aliases", "the member's old address on this site, to 301 to the new one"],
  ]) w(`| \`${f}\` | ${cell(d)} |`);
  w();
  w(`## Forms (\`${FORM_SCHEMA}\`, \`content/forms/\`)`);
  w();
  w("Every form has an open/closed switch that the server enforces (a stale tab that sends after closing is refused");
  w("and keeps the answers), a version that rises with every published change, stable question ids, sections that");
  w("may show only when an earlier answer holds, and a workflow (Connect queue, owner, receipt, backup). Question types:");
  w();
  w("| Type | Shows as | Has options | Limit |");
  w("|---|---|---|---|");
  const limit = (v) => (v.max ? `${v.max} characters` : v.maxItems ? `${v.maxItems} links, https only, one per line` : v.maxBytes ? `one PDF, ${v.maxBytes / (1024 * 1024)} MB` : "");
  for (const [k, v] of Object.entries(QUESTION_TYPES)) w(`| \`${k}\` | ${v.input} | ${v.options ? "yes" : v.list ? "the site's resource list" : ""} | ${limit(v)} |`);
  w();
  w("A question has an `id`, a `type`, a `label` and may have:");
  w();
  w("| Field | What it does |");
  w("|---|---|");
  for (const [f, d] of [
    ["required", "true: the form will not send without an answer"],
    ["help", "prose under the label (see below)"],
    ["options", "`[{ id, label }]` for a type with options; ids are permanent"],
    ["resources", "`resource` only: `[{ id, name }]`, written by the build from the list the resource viewer shows; an editor never types or keeps it"],
    ["allowOther", "`choice` and `checkboxes` only: adds an Other with its own words"],
    ["showIf", "`{ question, equals | in | includes }` on an earlier question; not on `links`, `rank`, `file` or `resource`"],
    ["maxLength, min, max, maxSelected", "tighter limits than the type's own"],
    ["maxLinks", "`links` only: 1 to 10"],
    ["confirmText", "`confirm` only: the checkbox's words, when the label is a heading above them"],
    ["doc", "`agree` only, and required there: the legal document's identifier (lowercase letters, digits and hyphens, 1 to 60 characters), named once per form — two agreements in one form never name the same document. An agreement is always required and never conditional: neither the question nor its section may carry `showIf`, and no condition may target an agreement"],
    ["confidential", "true: the answer goes to Connect only; the site's staff page, logs and analytics leave it out, and backups leave it out too unless `BACKUP_CONFIDENTIAL` is set to `include`"],
  ]) w(`| \`${f}\` | ${cell(d)} |`);
  w();
  w("A ranking arrives in Connect as `[\"1. Programs\", …]` and is kept as option ids, first choice first. A file answer");
  w("arrives as `\"name (size)\"` with a `files` list naming each file's `fileId`, `bytes` and `sha256`; the bytes are");
  w("collected separately and never sent in an answer. A file question is refused on an anonymous form.");
  w();
  w("**Prose** (a form's or section's `intro`, a question's `help`) is a string, or a list of parts: a paragraph, `{ heading }`,");
  w("`{ list, ordered }`, `{ links: [{ href, label }] }` or `{ more, body }`: secondary help shown closed under its label `more`,");
  w("its `body` a list of the other parts, never empty. Links start `https://`, `mailto:`, `/` or `#`. Plain words only:");
  w("the site adds the markup.");
  w();
  w("## Every other word (`content/text.json`)");
  w();
  w(`${Object.keys(registry.text).length} keys. Keys are permanent. Required text cannot be published empty; a`);
  w("`{{placeholder}}` its default has may be kept or dropped as the editor chooses; optional text disappears from the page when published empty.");
  w();
  for (const g of registry.groups) {
    const keys = Object.entries(registry.text).filter(([, e]) => e.group === g.id);
    w(`### ${g.label} (${keys.length})`);
    w();
    w("| Key | Default | Where it shows | |");
    w("|---|---|---|---|");
    for (const [k, e] of keys) w(`| \`${k}\` | ${cell(e.text)} | ${cell(e.where)} | ${[e.optional ? "optional" : "", ...placeholders(e.text).map((p) => `\`{{${p}}}\``)].filter(Boolean).join(" ")} |`);
    w();
  }
  w("## Also edited in Connect");
  w();
  w("- **Site settings** (`content/site.json`): menus, the header button, the support line, the footer. The site's name, search");
  w("  description and accessibility email are changed live on this site's staff page, by someone with `site.publish`; the");
  w("  addresses and the language stay a change in the file.");
  w("- **Media library** (`media/manifest.json`): each photo's description (alt text), focal point and provenance. Any slot");
  w("  may instead hold a pasted link (see Photos), so a photo can be swapped without adding it to the library.");
  w("- **Mood check-in** (`content/widgets/mood.json`): the moods, their colours and messages, and the line after a tap — its words, the address its link carries, and the words of it that form the link.");
  return out.join("\n") + "\n";
}

if (isDirect(import.meta.url)) {
  const text = contract();
  if (process.argv.includes("--check")) {
    const current = fs.existsSync(FILE) ? fs.readFileSync(FILE, "utf8") : "";
    if (current !== text) { console.log("docs/CONNECT-EDITOR-CONTRACT.md is out of date: run node ops/contract.mjs"); process.exit(1); }
    console.log("docs/CONNECT-EDITOR-CONTRACT.md is current");
  } else {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, text);
    console.log(`wrote docs/CONNECT-EDITOR-CONTRACT.md (${text.split("\n").length} lines)`);
  }
}
