/* The page pop-up's decisions, kept apart from its wiring (src/client/popup.js) so they can be
   tested without a page: whether this visitor sees this pop-up now. A pop-up is shown once per
   visitor per pop-up: a dismissal is remembered on the device against the pop-up's stamp of
   what it says (src/render/blocks/popup.mjs), so edited words are a new pop-up and show again.
   It stays shut for a visitor who asked for reduced motion, inside a frame (the staff page's
   previews frame pages), and while the page is being edited — unless a staff member is
   previewing this pop-up on purpose (its address asks for it, and the staff hint cookie the
   head script already trusts is set), which shows it whatever the other answers are. */

export const popKey = (id) => `bss-pop-${id}`;

export function popShouldShow({ stamp, dismissedStamp, reducedMotion, framed, editing, preview }) {
  if (preview) return true;
  if (framed || editing || reducedMotion) return false;
  return dismissedStamp !== stamp;
}
