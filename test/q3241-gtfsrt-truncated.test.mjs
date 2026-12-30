import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeFeed } from "../netlify/lib/gtfsrt.mjs";

test("Q-3241: a length-delimited field running past the buffer throws", () => {
  const truncated = Buffer.from([0x0a, 0x05, 0x01, 0x02]);
  assert.throws(() => decodeFeed(truncated), /runs off the end/);
  const exact = Buffer.from([0x0a, 0x02, 0x08, 0x01]);
  assert.doesNotThrow(() => decodeFeed(exact));
});
