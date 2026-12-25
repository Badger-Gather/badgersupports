/* The personal-data scan behind check.mjs gate "nothing private in the repository".
 * A finding names only the file and the line: the matched value is never printed,
 * so a check log can be shared without spreading the value it found.
 * Allowed email domains are the organisation's own domains, any wisc.edu
 * address (the university's organisational addresses, subdomains included),
 * and the reserved fixture domains. The resource directory file is exempt from
 * the address and phone scans only; the credential scan reads every file. */

import fs from "node:fs";
import path from "node:path";

const ALLOWED_EMAIL_DOMAINS = new Set([
  "badgersupports.org",
  "badgerspill.org",
  "supportbadgers.org",
  "example.org",
  "example.com",
]);

export function isAllowedEmail(address) {
  const domain = address.slice(address.lastIndexOf("@") + 1).toLowerCase();
  return ALLOWED_EMAIL_DOMAINS.has(domain) || domain === "wisc.edu" || domain.endsWith(".wisc.edu");
}

const OK_PHONE = new Set(["608-265-5600", "6082655600", "741741"]);

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
/* Separators between the number's parts are optional: a bare 10-digit number
 * is a phone number too. The digit groups still total exactly ten (plus an
 * optional country code), and the word boundaries keep a longer digit run —
 * an order or account number — from matching in part. */
const PHONE_RE = /\b(?:\+?1[ -.]?)?\(?\d{3}\)?[ -.]?\d{3}[ -.]?\d{4}\b/g;
const CREDENTIAL_RE = /AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{30,}|xox[bpa]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY|sk-[A-Za-z0-9]{20,}|postgres(ql)?:\/\/[^\s"']+:[^\s"']+@/;
const STAFF_PATH_RE = /\/about\/our-team\/(advisors|directors|general-staff|volunteers)\/[a-z]/g;

const lineAt = (text, index) => text.slice(0, index).split("\n").length;

/* Scan one file's text. relPath is the name findings carry; directory exempts
 * the address and phone scans for that file only. */
export function scanPersonalData(relPath, text, { directory = false } = {}) {
  const problems = [];
  if (!directory) {
    for (const m of text.matchAll(EMAIL_RE)) {
      if (!isAllowedEmail(m[0])) problems.push(`${relPath}:${lineAt(text, m.index)}: address`);
    }
    for (const m of text.matchAll(PHONE_RE)) {
      if (/^\d+$/.test(m[0])) {
        /* A separator-less digit string is ambiguous, so the bare form carries
         * guards the separated form does not need: it must be NANP-shaped (an
         * area code and an exchange each starting 2–9, which a Unix timestamp
         * or an identifier starting with 1 is not); it must not be a decimal
         * fraction or a URL path segment (preceded by "." or "/"); it must not
         * be an unquoted numeric literal (a hash constant or a timestamp
         * field: an operator or bracket before it and a delimiter after it);
         * and the digits of a tel: URI are the dial form of a number whose
         * displayed form the scan reads where it is displayed. */
        const digits = m[0].length === 11 && m[0].startsWith("1") ? m[0].slice(1) : m[0];
        if (digits[0] < "2" || digits[3] < "2") continue;
        const prev = text[m.index - 1] || "";
        if (prev === "." || prev === "/") continue;
        if (text.slice(Math.max(0, m.index - 4), m.index) === "tel:") continue;
        let p = m.index - 1;
        while (text[p] === " ") p--;
        const next = text[m.index + m[0].length] || "";
        if ("=:(,[".includes(text[p] || "") && ",;)]}".includes(next)) continue;
      }
      const normalized = m[0].replace(/^\+?1[ -.]?/, "").replace(/[() .]/g, "-").replace(/^-|-(?=-)/g, "");
      if (!OK_PHONE.has(normalized)) problems.push(`${relPath}:${lineAt(text, m.index)}: phone`);
    }
  }
  const credentialAt = text.search(CREDENTIAL_RE);
  if (credentialAt >= 0) problems.push(`${relPath}:${lineAt(text, credentialAt)}: looks like a credential`);
  for (const m of text.matchAll(STAFF_PATH_RE)) {
    problems.push(`${relPath}:${lineAt(text, m.index)}: staff profile path`);
  }
  return problems;
}

/* Scan the given absolute file paths under root; findings carry root-relative
 * file and line only. */
export function personalDataProblems(root, files) {
  const directory = path.join(root, "content", "fixtures", "resources.json");
  const problems = [];
  for (const f of files) {
    const text = fs.readFileSync(f, "utf8");
    problems.push(...scanPersonalData(path.relative(root, f), text, { directory: f === directory }));
  }
  return problems;
}
