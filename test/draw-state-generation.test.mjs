/* The draw state's generation guard and staleness bound (draw-state.mjs, PR #14
 * T14-MF6 / T14-33): a refresh writes its snapshot only over the copy it read, so a
 * staff save landing during the refresh's database read — the save empties the note —
 * is never undone by the refresh restoring the old rows as fresh; and the form-state
 * poll (heldOnly) stands on a held copy only within the same hour the page draw uses,
 * so a save whose invalidation failed still bounds the poll's staleness to the hour.
 * Every person here is fictional. */

import test from "node:test";
import assert from "node:assert/strict";
import { freshPglite, useAdapter, q } from "../netlify/lib/db.mjs";
import { useStore, memoryStore, noteGet, noteSet } from "../netlify/lib/published.mjs";
import { drawStateNow, forgetDrawState, invalidateDrawState, DRAW_STATE_SCHEMA } from "../netlify/lib/draw-state.mjs";

const HOUR = 60 * 60 * 1000;
const note = (at, state) => ({ schema: DRAW_STATE_SCHEMA, at, settings: {}, states: { "workshop-request": state }, programsOff: [] });

async function given(store) {
  process.env.LOCAL_DB = "pglite";
  useAdapter(await freshPglite());
  useStore(store);
  forgetDrawState();
  await q("INSERT INTO form_state (form_key, state, changed_by) VALUES ('workshop-request','open','test-director') ON CONFLICT (form_key) DO UPDATE SET state='open'");
}

test("a save landing during a refresh is not undone by it: the stored note carries the post-save rows", async () => {
  const inner = memoryStore();
  let fired = false;
  /* The first attempt to write a fresh (at > 0) draw-state note first performs the save
     and its invalidation — the database row closes and the note is emptied — exactly as
     a staff save landing between the refresh's database read and its note write would. */
  const hook = async (key, value) => {
    if (!fired && key === "notes/draw-state" && value && value.at > 0) {
      fired = true;
      await q("UPDATE form_state SET state='closed' WHERE form_key='workshop-request'");
      await inner.set("notes/draw-state", { schema: DRAW_STATE_SCHEMA, at: 0, settings: {}, states: {}, programsOff: [] });
    }
  };
  const wrapper = {
    kind: "memory",
    async get(k) { return inner.get(k); },
    async set(k, v) { await hook(k, v); return inner.set(k, v); },
    async getEntry(k) { return inner.getEntry(k); },
    async setEntry(k, v, c) { await hook(k, v); return inner.setEntry(k, v, c); },
  };
  await given(wrapper);
  const now = Date.now();
  await inner.set("notes/draw-state", note(now - 2 * HOUR, "open"));
  const out = await drawStateNow({ now });
  assert.equal(out.states["workshop-request"], "closed", "the refresh answers with the post-save rows");
  const stored = await noteGet("draw-state");
  assert.equal(stored.states["workshop-request"], "closed", "the stored note was not restored to the pre-save rows");
  assert.equal(stored.at, now, "the stored note is the refresh's own fresh copy");
});

test("the poll stands on a held copy within the hour, and refreshes past it even when no invalidation landed", async () => {
  await given(memoryStore());
  const now = Date.now();
  await q("UPDATE form_state SET state='closed' WHERE form_key='workshop-request'");
  await noteSet("draw-state", note(now - 10 * 60 * 1000, "open"));
  const within = await drawStateNow({ heldOnly: true, now });
  assert.equal(within.states["workshop-request"], "open", "within the hour the poll answers from the held copy, no statement");
  await noteSet("draw-state", note(now - 2 * HOUR, "open"));
  const past = await drawStateNow({ heldOnly: true, now });
  assert.equal(past.states["workshop-request"], "closed", "past the hour the poll refreshes from the database instead of serving the old copy");
  assert.equal(past.at, now);
  const stored = await noteGet("draw-state");
  assert.equal(stored.at, now, "the refresh replaced the stale note");
});

test("a stale note refreshes and persists, and an invalidation still empties the note for the next draw", async () => {
  await given(memoryStore());
  const now = Date.now();
  await noteSet("draw-state", note(now - 2 * HOUR, "closed"));
  const out = await drawStateNow({ now });
  assert.equal(out.states["workshop-request"], "open", "the refresh reads the live rows");
  assert.equal((await noteGet("draw-state")).at, now, "and stores them as the fresh note");
  await invalidateDrawState();
  assert.equal((await noteGet("draw-state")).at, 0, "a save's invalidation empties the note");
  const after = await drawStateNow({ now: now + 1000 });
  assert.equal(after.states["workshop-request"], "open");
  assert.equal((await noteGet("draw-state")).at, now + 1000, "the next draw refreshes the emptied note");
});

test("P19-17: a second invalidation drops a held copy taken under the first, though both emptied notes read at 0", async () => {
  const inner = memoryStore();
  const wrapper = {
    kind: "memory",
    async get(k) { return inner.get(k); },
    async set(k, v) { return inner.set(k, v); },
    async getEntry(k) { return inner.getEntry(k); },
    async setEntry() { throw new Error("fictional store write failure"); },
  };
  await given(wrapper);
  const now = Date.now();
  await invalidateDrawState();
  const first = await drawStateNow({ now });
  assert.equal(first.states["workshop-request"], "open", "the first refresh answers from its read; its note write failed, so the copy is held");
  await q("UPDATE form_state SET state='closed' WHERE form_key='workshop-request'");
  /* The second save's invalidation lands from another instance (a fresh module over
     the same store and database): this instance's held copy is not cleared by it,
     which is exactly the case the held copy's own guard exists for. */
  const other = await import("../netlify/lib/draw-state.mjs?second-instance");
  await other.invalidateDrawState();
  const second = await drawStateNow({ now });
  assert.equal(second.states["workshop-request"], "closed", "the held copy from before the second save does not stand under the second invalidation");
});
