/* Section spacing, reported: the two shapes the spacing pass of 3 December 2026
 * found in the similar-improvements batch, read statically from the content and
 * the stylesheet, in the shape of SPILL's ops/check-spacing.mjs.
 *
 * 1. A text block carrying both a frame and boxed. The frame already draws the
 *    block's card; the boxed rule's shorthand padding (all four sides at --s5)
 *    then overrides the wrap's inline gutter padding and, on a quiet frame, its
 *    --s4 block padding, so the block's words sit in from every framed neighbour
 *    on its page. blocks.css carries a framed-boxed rule that puts the wrap's
 *    padding back on the frame's steps; this scan names every block that relies
 *    on that rule, and reports it as a finding if the rule ever goes missing.
 *
 * 2. A page whose text run mixes framed sections with unframed boxed sections.
 *    A framed section pads --s6 above and below (72px of open page between two
 *    framed cards); an unframed boxed section follows the band rhythm (no top
 *    padding, --s7 below — 48px under its card). Mixed in one run, the junctions
 *    read unevenly (the equity page read 36, 48 and 84px) unless the page
 *    carries its own junction rules setting the later section's top padding.
 *    This scan names every mixed junction the stylesheet does not cover.
 *
 * Report only, like steps 5d and 5e of ops/check.mjs: findings are printed and
 * never fail the check (owner ruling, 28 November 2026 — checks report, they
 * never block). What it cannot see — spacing inside a block's own layout — is
 * left to the rendered probes the builders run. */

import fs from "node:fs";
import path from "node:path";

export function spacingProblems(root) {
  const findings = [];
  const cssFile = path.join(root, "src", "styles", "blocks.css");
  const css = fs.existsSync(cssFile) ? fs.readFileSync(cssFile, "utf8") : "";
  const framedBoxedCovered = css.includes(".text-block.is-boxed.frame--quiet") && css.includes(".text-block.is-boxed.frame--panel");

  const pagesDir = path.join(root, "content", "pages");
  for (const name of fs.readdirSync(pagesDir).filter((f) => f.endsWith(".json")).sort()) {
    const page = JSON.parse(fs.readFileSync(path.join(pagesDir, name), "utf8"));
    const texts = (page.blocks || []).filter((b) => b.type === "text");

    /* Shape 1: framed and boxed at once. */
    for (const b of texts) {
      if (b.frame && b.boxed) {
        findings.push(`${page.id}: text block ${b.id} carries both a frame (${b.frame}) and boxed — its wrap padding follows the frame ${framedBoxedCovered ? "under the framed-boxed rule in blocks.css" : "ONLY while blocks.css keeps the framed-boxed rule, WHICH IS MISSING"}`);
      }
    }

    /* Shape 2: a mixed run — framed text sections and unframed boxed text
       sections on one page. Every junction after the run's first section then
       needs the page's own top-padding rule for the later section, unless the
       pair is framed on both sides (their --s6 paddings already meet at 72px). */
    const framed = texts.filter((b) => b.frame);
    const unframedBoxed = texts.filter((b) => !b.frame && b.boxed);
    if (framed.length && unframedBoxed.length) {
      /* Adjacency is read on the unfiltered block sequence: two text sections
       * with a non-text block between them are not a junction. */
      const blocks = page.blocks || [];
      for (let i = 1; i < blocks.length; i++) {
        const prev = blocks[i - 1], next = blocks[i];
        if (prev.type !== "text" || next.type !== "text") continue;
        if (prev.frame && next.frame) continue;
        const covered = new RegExp(`body\\[data-page="${page.id}"\\][^{]*(?:#${next.id}|\\[data-block="${next.id}"\\])\\s*\\{[^}]*padding-top`).test(css);
        if (!covered) {
          findings.push(`${page.id}: mixed framed and boxed text sections — the junction at ${next.id} has no page junction rule in blocks.css, so its gap leaves the page's framed rhythm`);
        }
      }
    }
  }
  return findings;
}
