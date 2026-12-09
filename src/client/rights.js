/* The records-request page (netlify/lib/rights-page.mjs). The server draws every state; this
 * script shows the one the visitor has reached and carries the three calls behind them: ask
 * for the emailed link, trade the link in the address for the verified state, and file the
 * request. The link rides the address's fragment, so it never reaches a server log; it is
 * cleared from the address bar before it is traded. Nothing the calls answer says whether any
 * record exists — the start call's answer is the same either way, and a filed request is
 * answered by email, never on this page. */

import { t } from "./text.js";
import { deadline } from "./fetch-timeout.js";

/* The address shape the server checks form answers and rights requests against
   (src/shared/forms.mjs's EMAIL_RE, carried here as rights.mjs carries its own
   copy): the start form is novalidate, so this script is the only shape check
   before the 'started' state. */
const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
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
  /* Every call runs under the shared deadline (fetch-timeout.js): a request that hangs
     is aborted when it passes, so the caller's failure state takes over and send()'s
     finally restores the button, instead of the wait standing forever. */
  const post = async (path, body) => {
    const limit = deadline();
    try {
      const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(body), signal: limit.signal });
      /* A body that cannot be read is a failed call, not an empty answer
         (P18-22): returning the status alone would let the exchange caller
         call a link expired when its trade may already have succeeded. */
      const j = await r.json().catch(() => null);
      if (j === null) return { status: 0, body: {} };
      return { status: r.status, body: j };
    } finally { limit.clear(); }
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

  /* The session check, shared by arrival and by exchange recovery: it answers
     whether a session cookie from an earlier trade is live, and nothing else. */
  const checkSession = async () => {
    const limit = deadline();
    try {
      const r = await fetch("/api/rights/session", { headers: { accept: "application/json" }, signal: limit.signal }).catch(() => null);
      return r ? await r.json().catch(() => ({})) : {};
    } finally { limit.clear(); }
  };

  /* The recovery check after a failed trade: the session counts only when it
     belongs to this link's address. A live session from an earlier trade for
     a different address must not open the form here — the form files under
     the session's address, not the link's. */
  const checkSessionForToken = async (token) => {
    const r = await post("/api/rights/session", { token }).catch(() => null);
    return r && r.status === 200 ? r.body : {};
  };

  /* The filed state, with the reference the visitor is told to keep. */
  const showSent = (ref) => {
    const node = states.sent.querySelector("[data-rights-ref]");
    if (node) node.textContent = t("rights.form.ref", { ref });
    show("sent");
  };

  const startButton = states.start.querySelector("[data-rights-send]");
  const fileButton = states.form.querySelector("[data-rights-send]");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (state === "start") {
      const email = form.querySelector("#rights-email").value.trim();
      /* An unshaped address is refused here, before the call and the 'started'
         state (Q-3317): the server answers an unshaped address with the same
         200 as a shaped one while sending nothing, so without this check the
         page would show 'started' for an address no link was sent to. */
      if (!EMAIL_RE.test(email)) { fail([t("rights.error.email")]); return; }
      const r = await send(startButton, () => post("/api/rights/start", { email })).catch(() => null);
      if (!r || r.status !== 200) { fail([withReference(t("rights.error.failed"), r)]); return; }
      show("started");
    } else if (state === "form") {
      const kind = form.querySelector("input[name=kind]:checked")?.value || "";
      if (!kind) { fail([t("rights.error.kind")]); return; }
      const details = form.querySelector("#rights-details").value;
      const r = await send(fileButton, () => post("/api/rights/file", { kind, details })).catch(() => null);
      if (r && r.status === 200 && r.body.ref) { showSent(r.body.ref); return; }
      if (!r || r.status !== 200) {
        /* A filing whose answer was lost may still have landed: filing spent the
           session in the same transaction that created the request, so a retry can
           only be refused, and the visitor would never see the reference. Before
           reporting failure, the session check is asked for the reference of the
           request this session already filed, and the confirmation is recovered
           from it. Only a session with no filing behind it reports the failure. */
        const j = await checkSession().catch(() => ({}));
        if (j.filedRef) { showSent(j.filedRef); return; }
        fail([withReference(t(r?.status === 401 ? "rights.error.session" : "rights.error.failed"), r)]);
        return;
      }
      /* The confirmation stands only with the reference the visitor is told to keep:
         a 200 without one is not a filing anyone can point to, so it fails like any
         other failed filing instead of showing the sent state. */
      if (!r.body.ref) { fail([t("rights.error.failed")]); return; }    }
  });
  states.sent.querySelector("[data-rights-close]")?.addEventListener("click", () => window.close());

  /* Arrival: a link in the address trades for the verified state (or confirms a correction's
   * new address); without one, a live session from an earlier trade shows the form. */
  const match = /#t=([A-Za-z0-9_-]+)/.exec(location.hash);
  if (match) {
    history.replaceState(null, "", location.pathname);
    /* While the trade is out the start controls must not complete over its
       answer (P18-52): the state leaves "start" until the trade settles. */
    state = "exchanging";
    const r = await post("/api/rights/exchange", { token: match[1] }).catch(() => null);
    if (r && r.status === 200 && r.body.state === "form") show("form");
    else if (r && r.status === 200 && r.body.state === "swapped") show("swapped");
    /* Only the exchange's own refusal — the 400 that names the session error — says
       the link itself is dead. Every other failure (no answer at all, a 429 from the
       rate limit that runs before the exchange, a server failure) is temporary: the
       link is not called expired for it, and the retry path below applies. */
    else if (r && r.status === 400 && r.body.error === "rights.session") {
      show("expired");
      /* The expired panel carries the reference like every other error: the server
         reference from the refusal's answer. */
      const line = document.createElement("p");
      line.className = "error-reference";
      line.textContent = t("error.reference", { id: r?.body?.reference || CLIENT_TYPES.network });
      states.expired?.append(line);
    }
    else {
      /* The trade may already have landed on the server, spending the token and
         setting the session cookie, before its answer was lost. The session is
         checked against this link first (Q-3317): a live session for this
         link's own address recovers the verified state here, instead of
         restoring a spent token whose retry could only be refused as
         expired — and a session belonging to another address does not. */
      const j = await checkSessionForToken(match[1]).catch(() => ({}));
      if (j.verified) show("form");
      else {
        /* No session either: the trade did not land. The token goes back into
           the address's fragment — where it never reaches a server log — so reloading
           the page retries the exchange, and the start state reports the failed try
           instead of calling a good link expired. */
        history.replaceState(null, "", `${location.pathname}#t=${match[1]}`);
        show("start");
        fail([withReference(t("rights.error.failed"), r)]);
      }    }
  } else {
    const j = await checkSession();
    if (j.verified) show("form");
  }
}
