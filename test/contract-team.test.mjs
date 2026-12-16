/* The team export contract, consumer's half (28 November 2026, testing strategy, round-2
 * proposal 7).
 *
 * Connect's publicTeam export is this site's source for the Our Team page. The reader
 * (ops/connect-feed.mjs's mapTeam, netlify/lib/live-team.mjs's teamNow and publicUpload)
 * drops or refuses anything that is not in the shape it expects — silently, from a visitor's
 * side of the page. The shape is written down as one file, test/fixtures/team-export.contract.json,
 * which lives byte-identical in both repositories; the provider's half is Connect's
 * ops/suite_contract_team.mjs, which makes the real signed call and asserts the real reply
 * against the same file. A change to the export's shape is a change to that file in both
 * repositories in the same work pass, with both tests run.
 *
 * What is proved here, with no network: the fixture's recorded reply — a reply inside the
 * contract — goes through this site's real reader and loses nothing. Every person survives
 * mapTeam with nothing dropped, and teamNow, served the same reply by a stubbed Connect,
 * keeps the photo: its address parses under publicUpload's rules to the person's own id and
 * the version the reply carried. If the reader's rules ever stop accepting a reply the
 * contract allows, this test fails in this site's own gate — before the page empties.
 */
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import { mapTeam, TEAM_EXPORT } from "../ops/connect-feed.mjs";
import { useConnect } from "../netlify/lib/connect.mjs";
import { teamNow, publicUpload } from "../netlify/lib/live-team.mjs";

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const CONTRACT = JSON.parse(fs.readFileSync(path.join(HERE, "fixtures", "team-export.contract.json"), "utf8"));
const REPLY = CONTRACT.reply;
const ORIGIN = "https://home.badgersupports.org";

after(() => { useConnect(null); });

test("contract-team: the fixture names the schema this site's reader requires", () => {
  assert.equal(CONTRACT._contract.reply.schema, TEAM_EXPORT);
  assert.equal(REPLY.schema, TEAM_EXPORT);
  assert.equal(REPLY.ok, true);
  assert.ok(Array.isArray(REPLY.people) && REPLY.people.length > 0);
});

test("contract-team: mapTeam drops nothing from a reply inside the contract", () => {
  const { team, dropped } = mapTeam(structuredClone(REPLY));
  assert.deepEqual(dropped, []);
  assert.equal(team.people.length, REPLY.people.length);
  for (const want of REPLY.people) {
    const got = team.people.find((p) => p.id === want.id);
    assert.ok(got, `the reply's person ${want.id} survives mapping`);
    assert.equal(got.slug, want.slug);
    assert.equal(got.group, want.group);
    assert.deepEqual(got.bio, want.bio);
    if (want.name) assert.equal(got.name, want.name);
    if (want.title) assert.equal(got.title, want.title);
    if (want.contact) assert.equal(got.contact, want.contact);
  }
});

test("contract-team: a photo address inside the contract parses to the person's id and version", () => {
  const withPhoto = REPLY.people.find((p) => p.photo);
  assert.ok(withPhoto, "the fixture's reply carries a photo to read");
  const parsed = publicUpload(withPhoto.photo.url, ORIGIN);
  assert.ok(parsed, "publicUpload accepts the contract's photo address");
  assert.equal(parsed.uploadId, withPhoto.id);
  assert.equal(parsed.version, new URL(withPhoto.photo.url).searchParams.get("v"));
});

test("contract-team: teamNow, served the recorded reply, keeps every person and the photo", async () => {
  const cfg = {
    url: ORIGIN, keyId: "contract-team-key", secret: "contract-team-secret-not-a-secret-0001",
    fetch: async (href, init) => {
      const u = new URL(href);
      assert.equal(u.origin, ORIGIN);
      assert.equal(u.pathname, "/api");
      return new Response(JSON.stringify(REPLY), { status: 200, headers: { "content-type": "application/json" } });
    },
  };
  useConnect(cfg);
  const team = await teamNow();
  assert.equal(team.people.length, REPLY.people.length);
  const withPhoto = REPLY.people.find((p) => p.photo);
  const got = team.people.find((p) => p.id === withPhoto.id);
  assert.ok(got && got.photo, "the photo survives teamNow");
  assert.equal(got.photo.uploadId, withPhoto.id);
  assert.equal(got.photo.version, new URL(withPhoto.photo.url).searchParams.get("v"));
  assert.equal(got.photo.alt, withPhoto.photo.alt);
});
