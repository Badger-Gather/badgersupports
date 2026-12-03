/* The Copy buttons in the SPILL form-sharing section (src/render/blocks/
 * spillshare.mjs): each copies the code standing in its own box — the code
 * element's text as the page shows it, which is the code itself, character for
 * character — and uncovers the box's "Copied" note. The copying is email.js's,
 * the same the email links use. A copy that did not happen never uncovers the
 * note. Without this file the code still stands in its boxes, to be copied by
 * hand. */

import { copyText } from "./email.js";

for (const box of document.querySelectorAll(".share-code-box")) {
  const button = box.querySelector("[data-share-copy]");
  const code = box.querySelector("[data-share-code]");
  const note = box.querySelector(".share-copied");
  const failed = box.querySelector(".share-failed");
  if (!button || !code || !note) continue;
  button.addEventListener("click", async () => {
    if (await copyText(code.textContent)) {
      note.hidden = false;
      if (failed) failed.hidden = true;
    } else if (failed) {
      /* A failed copy is a recoverable step, not a silent dead end (WF89-77): say so in the
         box and select the code, so the visitor can copy it by hand. */
      note.hidden = true;
      failed.hidden = false;
      const range = document.createRange();
      range.selectNodeContents(code);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    }
  });
}
