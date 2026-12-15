/* The records-request page (netlify/lib/rights-page.mjs). The server draws every state; this
 * script shows the one the visitor has reached and carries the three calls behind them: ask
 * for the emailed link, trade the link in the address for the verified state, and file the
 * request. The link rides the address's fragment, so it never reaches a server log; it is
 * cleared from the address bar before it is traded. Nothing the calls answer says whether any
 * record exists — the start call's answer is the same either way, and a filed request is
 * answered by email, never on this page. */

import { t } from "./text.js";
import { CLIENT_TYPES } from "./error-reference.mjs";

/* An error carries its reference after its words (shared/error-reference.mjs): the server
   reference from its answer, or the browser type alone when no answer came. */
const withReference = (words, r) => {
  const id = r?.body?.reference || (r?.status ? null : CLIENT_TYPES.network);
  return id ? `${words} ${t("error.reference", { id })}` : words;
};

const form = document.querySelector("[data-rights-form]");
if (form) {
  const states = Object.fromEntries([...form.querySelectorAll("[data-rights-state]")].map((n) => [n.dataset.rightsState, n]));
  const lede = document.querySelector("[data-rights-lede]");
  const ledeForm = document.querySelector("[data-rights-lede-form]");
  const errorsBox = form.querySelector("[data-rights-errors]");
  const errorList = form.querySelector("[data-rights-error-list]");
  let state = "start";

  const show = (name) => {
    state = name;
    for (const [key, node] of Object.entries(states)) node.hidden = key !== name;
    if (lede) lede.hidden = name !== "start";
    if (ledeForm) ledeForm.hidden = name === "start";
    errorsBox.hidden = true;
  };
  const fail = (messages) => {
    errorList.replaceChildren(...messages.map((m) => { const li = document.createElement("li"); li.textContent = m; return li; }));
    errorsBox.hidden = false;
    errorsBox.focus();
  };
  const post = async (path, body) => {
    const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(body) });
    let j = {};
    try { j = await r.json(); } catch { /* an unreadable answer is a failure like any other */ }
    return { status: r.status, body: j };
  };
  /* One send at a time: the button rests while its call is out, and the status line says so. */
  const send = async (button, work) => {
    const status = button.closest("[data-rights-state]")?.querySelector("[data-rights-status]");
    const label = button.textContent;
    button.disabled = true;
    button.textContent = t("rights.sending");
    if (status) status.textContent = t("rights.sending");
    try { return await work(); }
    finally { button.disabled = false; button.textContent = label; if (status) status.textContent = ""; }
  };

  const startButton = states.start.querySelector("[data-rights-send]");
  const fileButton = states.form.querySelector("[data-rights-send]");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (state === "start") {
      const email = form.querySelector("#rights-email").value.trim();
      if (!email) { fail([t("rights.error.email")]); return; }
      const r = await send(startButton, () => post("/api/rights/start", { email })).catch(() => null);
      if (!r || r.status !== 200) { fail([withReference(t("rights.error.failed"), r)]); return; }
      show("started");
    } else if (state === "form") {
      const kind = form.querySelector("input[name=kind]:checked")?.value || "";
      if (!kind) { fail([t("rights.error.kind")]); return; }
      const details = form.querySelector("#rights-details").value;
      const r = await send(fileButton, () => post("/api/rights/file", { kind, details })).catch(() => null);
      if (!r || r.status !== 200) { fail([withReference(t(r?.status === 401 ? "rights.error.session" : "rights.error.failed"), r)]); return; }
      const ref = states.sent.querySelector("[data-rights-ref]");
      if (ref) ref.textContent = r.body.ref ? t("rights.form.ref", { ref: r.body.ref }) : "";
      show("sent");
    }
  });
  states.sent.querySelector("[data-rights-close]")?.addEventListener("click", () => window.close());

  /* Arrival: a link in the address trades for the verified state (or confirms a correction's
   * new address); without one, a live session from an earlier trade shows the form. */
  const match = /#t=([A-Za-z0-9_-]+)/.exec(location.hash);
  if (match) {
    history.replaceState(null, "", location.pathname);
    const r = await post("/api/rights/exchange", { token: match[1] }).catch(() => null);
    if (r && r.status === 200 && r.body.state === "form") show("form");
    else if (r && r.status === 200 && r.body.state === "swapped") show("swapped");
    else {
      show("expired");
      /* The expired panel also stands for a failed trade, so it carries the reference like
         every other error: the server reference, or the browser type when no answer came. */
      const line = document.createElement("p");
      line.className = "error-reference";
      line.textContent = t("error.reference", { id: r?.body?.reference || CLIENT_TYPES.network });
      states.expired?.append(line);
    }
  } else {
    const r = await fetch("/api/rights/session", { headers: { accept: "application/json" } }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : {};
    if (j.verified) show("form");
  }
}
