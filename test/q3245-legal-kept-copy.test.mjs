import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { legalNow, forgetLegal } from "../netlify/lib/legal.mjs";
import { useStore, memoryStore, noteGet } from "../netlify/lib/published.mjs";
import { useConnect } from "../netlify/lib/connect.mjs";

const sha = s => crypto.createHash("sha256").update(s, "utf8").digest("hex");
const doc = version => ({ id: "privacy-policy", title: "Fictional Privacy Policy", version, words: `Fictional words ${version}.`, sha256: sha(`Fictional words ${version}.`), publishedAt: "2026-11-09T12:00:00Z" });
let reply = null, down = false;
const cfg = { url: "https://connect.example.test", keyId: "k", secret: "x".repeat(40),
  fetch: async () => { if (down) throw new TypeError("fictional outage"); return { json: async () => ({ ok: true, schema: "bss.legal-documents/1", documents: [structuredClone(reply)] }) }; } };
useConnect(cfg);
const old = console.error; console.error = () => {};
test.after(() => { console.error = old; useConnect(null); forgetLegal(); });

test("Q-3245: an older read's delayed kept-copy write does not replace newer stored documents", async () => {
  const inner = memoryStore();
  let release; const gate = new Promise(r => { release = r; });
  let gated = true;
  useStore({ ...inner, setEntry: async (...args) => { if (gated) { gated = false; await gate; } return inner.setEntry(...args); } });
  forgetLegal(); reply = doc(1); down = false;
  const stale = legalNow({ now: Date.now() });
  await new Promise(r => setTimeout(r, 30));
  forgetLegal(); reply = doc(2);
  const fresh = await legalNow({ now: Date.now() });
  assert.equal(fresh["privacy-policy"].version, 2);
  release();
  const staleResult = await stale;
  assert.equal(staleResult["privacy-policy"].version, 1, "the older caller still gets its own answer");
  const kept = await noteGet("public-legal-documents");
  assert.equal(kept.documents["privacy-policy"].version, 2, "the kept copy holds the newer documents");
  down = true; forgetLegal();
  const fallback = await legalNow({ now: Date.now() + 122_000 });
  assert.equal(fallback["privacy-policy"].version, 2, "the fallback serves the newer documents");
});
