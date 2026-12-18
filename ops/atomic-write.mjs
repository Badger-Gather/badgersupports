/* Atomic file replacement for the ops tools: write the complete new content to a
 * temporary file in the target's own directory, then rename it over the target.
 * A failure before the rename leaves the target exactly as it was — never
 * truncated or half-written — and a set of files is staged the same way: every
 * temporary file is complete before the first rename, and a rename that fails
 * part-way restores the files already replaced from the copies read before
 * staging. Used by ops/courses.mjs, ops/write-back.mjs and ops/transit-build.mjs
 * (Q-1457); test/atomic-write.test.mjs holds the permanent check. */

import fs from "node:fs";
import path from "node:path";

let seq = 0;
const tempFor = (file) => `${file}.tmp-${process.pid}-${++seq}`;

/* Replace one file with `data` (string or Buffer) only once the whole of it
   stands in a temporary file beside it. Throws with the target untouched when
   the temporary write or the rename fails. */
export function writeFileAtomicSync(file, data) {
  const tmp = tempFor(file);
  try {
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* the original error is the one to report */ }
    throw e;
  }
}

/* Replace several files as one generation: stage every file's complete content
   first, then rename them all. A staging failure changes nothing; a rename
   failure restores the files already renamed from their previous content (or
   removes ones that did not exist) before the error is thrown. */
export function replaceFilesSync(entries) {
  const staged = entries.map(({ file, data }) => ({ file, tmp: tempFor(file), data }));
  /* The previous contents are read before anything is staged, so a target that
     cannot be read (a directory, say) stops the set before a temporary exists. */
  const before = staged.map((s) => (fs.existsSync(s.file) ? fs.readFileSync(s.file) : null));
  try {
    for (const s of staged) fs.writeFileSync(s.tmp, s.data);
  } catch (e) {
    for (const s of staged) { try { fs.rmSync(s.tmp, { force: true }); } catch { /* keep the original error */ } }
    throw e;
  }
  const done = [];
  try {
    for (const [i, s] of staged.entries()) { fs.renameSync(s.tmp, s.file); done.push(i); }
  } catch (e) {
    for (const i of done.reverse()) {
      try {
        if (before[i] === null) fs.rmSync(staged[i].file, { force: true });
        else writeFileAtomicSync(staged[i].file, before[i]);
      } catch { /* best effort: the original error is the one to report */ }
    }
    for (const s of staged) { try { fs.rmSync(s.tmp, { force: true }); } catch { /* keep the original error */ } }
    throw e;
  }
}
