/* The SPILL band's info note (src/render/blocks/spill.mjs): the fold is a <details>, so a tap,
 * a key press and a screen reader open it without this file. This file adds the other two ways
 * the sites show held text: the note opens while a pointer rests on the fold, and while
 * keyboard focus is inside it. A press is what pins it: a press on a note the pointer or focus
 * is merely showing pins it open instead of folding it away, and a press on a pinned note
 * folds it away and mutes both the hover and the focus until each has left and come back —
 * a click leaves focus sitting on the summary, and neither the resting pointer nor that
 * sitting focus may spring the fold back open under the same press that closed it. */

for (const note of document.querySelectorAll("details.spill-note")) {
  const summary = note.querySelector("summary");
  if (!summary) continue;
  let pinned = false;    // a press opened it, or a press is holding it shut
  let hovering = false;  // a mouse pointer is resting on the fold
  let focused = false;   // focus is inside the fold
  let muteHover = false;
  let muteFocus = false;

  const settle = () => { note.open = pinned || (hovering && !muteHover) || (focused && !muteFocus); };

  summary.addEventListener("click", (e) => {
    /* The native toggle would fold a merely-shown note away; the press decides instead. */
    e.preventDefault();
    if (pinned) { pinned = false; muteHover = true; muteFocus = true; }
    else { pinned = true; muteHover = false; muteFocus = false; }
    settle();
  });
  note.addEventListener("pointerenter", (e) => {
    if (e.pointerType !== "mouse") return;
    hovering = true;
    settle();
  });
  note.addEventListener("pointerleave", (e) => {
    if (e.pointerType !== "mouse") return;
    hovering = false;
    muteHover = false;
    settle();
  });
  note.addEventListener("focusin", () => { focused = true; settle(); });
  note.addEventListener("focusout", (e) => {
    if (!note.contains(e.relatedTarget)) { focused = false; muteFocus = false; settle(); }
  });
}
