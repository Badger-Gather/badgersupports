/* Option 1 preview only: wrap the footer strip's three parts in .fb-group
   blocks with h2 headings. Headings reuse words already in the footer:
   "Contact" (the existing footer column title), and the two groups' own
   screen-reader names via ctx.t (footer.socialLabel / footer.legalLabel). */
import fs from "node:fs";

const file = process.argv[2];
let s = fs.readFileSync(file, "utf8");
const swap = (from, to) => {
  const n = s.split(from).length - 1;
  if (n !== 1) throw new Error(`anchor found ${n} times: ${from.slice(0, 60)}`);
  s = s.replace(from, to);
};

swap(
  `<div class="footer-bottom">\n    <p>\${accessibility(ctx)}</p>\n    <ul class="social"`,
  `<div class="footer-bottom">\n    <div class="fb-group">\n      <h2>Contact</h2>\n      <p>\${accessibility(ctx)}</p>\n    </div>\n    <div class="fb-group">\n      <h2>\${ctx.t("footer.socialLabel")}</h2>\n      <ul class="social"`
);
swap(
  `</ul>\n    <ul aria-label="\${ctx.t("footer.legalLabel")}">`,
  `</ul>\n    </div>\n    <div class="fb-group">\n      <h2>\${ctx.t("footer.legalLabel")}</h2>\n      <ul aria-label="\${ctx.t("footer.legalLabel")}">`
);
swap(
  `</ul>\n  </div>\n</div></footer>`,
  `</ul>\n    </div>\n  </div>\n</div></footer>`
);
fs.writeFileSync(file, s);
console.log("patched", file);
