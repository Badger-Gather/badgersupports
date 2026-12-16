/* The draw state (draw-state.mjs, owner 8 Dec 2026): a page draw stands on the form
 * settings, form switches and program switches as held in the published store, refreshed
 * from the database at most once an hour, so an idle site's draws never wake the database.
 * A save through the site's own writers empties the held copy at once. The state answer a
 * person filling in a form polls stands on the same held copy (11 December 2026): a switch
 * saved through the site shows on the next poll, and the poll itself runs no statement.
 * Every person here is fictional. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build, ROOT } from "../ops/build.mjs";
import { useContent } from "../netlify/lib/content.mjs";
import { useConnect } from "../netlify/lib/connect.mjs";
import { freshPglite, useAdapter, q } from "../netlify/lib/db.mjs";
import { useStore, memoryStore, noteGet, noteSet } from "../netlify/lib/published.mjs";
import { handlePage, useDist } from "../netlify/lib/pages.mjs";
import { handle } from "../netlify/lib/router.mjs";
import { setSwitch } from "../netlify/lib/intake.mjs";
import { emptyFormSettings, saveFormSettings } from "../netlify/lib/form-settings.mjs";
import { setProgramState } from "../netlify/lib/programs.mjs";
import { ORIGIN } from "./helpers.mjs";

const OUT = path.join(ROOT, "local", "test-build-draw-state");
await build({ out: OUT, serverDir: path.join(OUT, "_server"), media: false, today: "2026-12-15" });
const SERVER = JSON.parse(fs.readFileSync(path.join(OUT, "_server", "server.json"), "utf8"));
const NOW = Date.parse("2026-12-15T17:00:00Z");
const WHEN = { today: "2026-12-15", now: NOW };

async function given() {
  process.env.LOCAL_DB = "pglite";
  useAdapter(await freshPglite());
  useContent(SERVER);
  useDist(OUT);
  useStore(memoryStore());
  useConnect(null);
}

const get = (p, when = WHEN) => handlePage(new Request(ORIGIN + p), when);
const body = async (res) => res.text();
const FORM_PAGE = "/forms/workshop-request/";

test("a draw holds the switch rows: a write the site did not make shows only at the hourly refresh", async () => {
  await given();
  await setSwitch("workshop-request", "open", "test-director");
  const first = await body(await get(FORM_PAGE));
  assert.match(first, /data-form="workshop-request"/, "the form draws open");
  /* A row changed behind the site's back — no save, no invalidation. The held copy stands. */
  await q("UPDATE form_state SET state='closed' WHERE form_key='workshop-request'");
  const held = await body(await get(FORM_PAGE));
  assert.match(held, /data-form="workshop-request"/, "within the hour the draw stands on the held copy, not the database");
  const refreshed = await body(await get(FORM_PAGE, { today: "2026-12-15", now: NOW + 61 * 60 * 1000 }));
  assert.doesNotMatch(refreshed, /<form[\s>]/, "past the hour the draw refreshes and the form is closed");
});

test("a switch saved through setSwitch is on the very next draw", async () => {
  await given();
  await setSwitch("workshop-request", "open", "test-director");
  assert.match(await body(await get(FORM_PAGE)), /data-form="workshop-request"/);
  await setSwitch("workshop-request", "closed", "test-director");
  const closed = await body(await get(FORM_PAGE));
  assert.doesNotMatch(closed, /<form[\s>]/, "the save emptied the held copy, so the next draw reads the new state");
  await setSwitch("workshop-request", "open", "test-director");
  assert.match(await body(await get(FORM_PAGE)), /data-form="workshop-request"/, "and back on again");
});

test("settings saved through saveFormSettings are on the very next draw", async () => {
  await given();
  await setSwitch("workshop-request", "open", "test-director");
  assert.equal((await get(FORM_PAGE)).status, 200);
  const url = "https://docs.google.com/forms/d/e/fictional-example/viewform";
  await saveFormSettings("workshop-request", { ...emptyFormSettings(), version: 0, googleFormUrl: url }, "test-director");
  const away = await get(FORM_PAGE);
  assert.equal(away.status, 302, "the saved Google Form link sends the form's page straight there on the next draw");
  assert.equal(away.headers.get("location"), url);
});

test("a program switch saved through setProgramState is on the very next draw", async () => {
  await given();
  assert.equal((await get("/initiatives/housing-hub/")).status, 200);
  await setProgramState("housing", "off", "test-director");
  assert.equal((await get("/initiatives/housing-hub/")).status, 404, "the saved switch hides the page on the next draw");
  await setProgramState("housing", "on", "test-director");
  assert.equal((await get("/initiatives/housing-hub/")).status, 200, "and switching back restores it");
});

test("the state answer stands on the held copy, and a saved switch shows on the next poll", async () => {
  await given();
  await setSwitch("workshop-request", "open", "test-director");
  assert.match(await body(await get(FORM_PAGE)), /data-form="workshop-request"/);
  await q("UPDATE form_state SET state='closed' WHERE form_key='workshop-request'");
  assert.match(await body(await get(FORM_PAGE)), /data-form="workshop-request"/, "the draw still stands on the held copy");
  // The draw above is dated by the test clock; the poll runs on the real one. Restamp the
  // held copy to now, as a draw a moment ago in production would have left it.
  const note = await noteGet("draw-state");
  await noteSet("draw-state", { ...note, at: Date.now() });
  const state = await handle(new Request(`${ORIGIN}/api/forms/workshop-request/state`), { ip: "203.0.113.9" });
  assert.equal((await state.json()).state, "open", "the state check stands on the held copy within the hour");
  await setSwitch("workshop-request", "closed", "test-director");
  const after = await handle(new Request(`${ORIGIN}/api/forms/workshop-request/state`), { ip: "203.0.113.9" });
  assert.equal((await after.json()).state, "closed", "a switch saved through the site empties the held copy, so the next poll reads it");
});
