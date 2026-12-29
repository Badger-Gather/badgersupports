import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { legalNow, forgetLegal } from "../netlify/lib/legal.mjs";
import { useStore, memoryStore, noteGet } from "../netlify/lib/published.mjs";
import { useConnect } from "../netlify/lib/connect.mjs";

const sha = s => crypto.createHash("sha256").update(s, "utf8").digest("hex");
const doc = version => ({ id: "privacy-policy", title: "Fictional Privacy Policy", version, words: `Fictional words ${version}.`, sha256: sha(`Fictional words ${version}.`), publishedAt: "2026-11-09T12:00:00Z" });
const storedDoc = version => ({ id: "privacy-policy", title: "Fictional Privacy Policy", version, sha256: sha(`Fictional words ${version}.`), words: `Fictional words ${version}.`, publishedAt: "2026-11-09T12:00:00Z" });

let reply = null, down = false;
const cfg = { url: "https://connect.example.test", keyId: "k", secret: "x".repeat(40),
  fetch: async () => { if (down) throw new TypeError("fictional outage"); return { json: async () => ({ ok: true, schema: "bss.legal-documents/1", documents: [structuredClone(reply)] }) }; } };
useConnect(cfg);
const old = console.error; console.error = () => {};
test.after(() => { console.error = old; useConnect(null); forgetLegal(); });

test("Q-4021: a conditional-write retry does not overwrite a newer store with older documents", async () => {
  const inner = memoryStore();
  let injected = false;
  useStore({
    ...inner,
    setEntry: async (key, value, condition) => {
      if (!injected && key === "notes/public-legal-documents") {
        injected = true;
        // Another instance stores newer documents between this read's
        // entry read and its conditional write.
        await inner.set(key, { source: cfg.url, at: Date.now(), documents: { "privacy-policy": storedDoc(2) } });
      }
      return inner.setEntry(key, value, condition);
    },
  });
  forgetLegal(); reply = doc(1); down = false;
  const result = await legalNow({ now: Date.now() });
  assert.equal(result["privacy-policy"].version, 1, "this caller still gets its own answer");
  assert.equal(injected, true, "the newer store landed before the first conditional write");
  const kept = await noteGet("public-legal-documents");
  assert.equal(kept.documents["privacy-policy"].version, 2, "the kept copy still holds the newer documents after the retry");
  down = true; forgetLegal();
  const fallback = await legalNow({ now: Date.now() + 122_000 });
  assert.equal(fallback["privacy-policy"].version, 2, "the fallback serves the newer documents, not the superseded ones");
});
