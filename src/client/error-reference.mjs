/* The client modules import the error-reference types as a sibling
   ("./error-reference.mjs"); the build emits that sibling from
   src/shared/error-reference.mjs into the script bundle (ops/build.mjs).
   This re-export gives the same import its target in the source tree, so a
   module loaded straight from src/client/ resolves it the same way. */
export * from "../shared/error-reference.mjs";
