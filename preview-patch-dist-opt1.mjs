/* Option 1 preview only, applied to the BUILT home page (dist/index.html):
   wrap the footer strip's three parts in .fb-group blocks with h2 headings.
   Headings use only words already in the footer: "Contact" (the existing
   footer column title) and the two groups' own screen-reader names
   ("Badger Supports elsewhere", "Legal and staff"). */
import fs from "node:fs";

const file = process.argv[2];
let s = fs.readFileSync(file, "utf8");
const swap = (from, to) => {
  const n = s.split(from).length - 1;
  if (n !== 1) throw new Error(`anchor found ${n} times: ${from.slice(0, 60)}`);
  s = s.replace(from, to);
};

swap(
  `<div class="footer-bottom">\n    <p>Feedback`,
  `<div class="footer-bottom">\n    <div class="fb-group">\n      <h2>Contact</h2>\n      <p>Feedback`
);
swap(
  `</p>\n    <ul class="social"`,
  `</p>\n    </div>\n    <div class="fb-group">\n      <h2>Badger Supports elsewhere</h2>\n      <ul class="social"`
);
swap(
  `</ul>\n    <ul aria-label="Legal and staff">`,
  `</ul>\n    </div>\n    <div class="fb-group">\n      <h2>Legal and staff</h2>\n      <ul aria-label="Legal and staff">`
);
swap(
  `</ul>\n  </div>\n</div></footer>`,
  `</ul>\n    </div>\n  </div>\n</div></footer>`
);
fs.writeFileSync(file, s);
console.log("patched", file);
