/* The server half of the error-reference scheme (src/shared/error-reference.mjs): mints the
   incident code, looks the type up in the registry, and writes the one structured log line
   every error gets — incident code, E-number, dotted code, route, status, time — so a
   reference a visitor quotes finds its line by either half. */
import { newIncidentCode, typeFor, referenceText } from "../../src/shared/error-reference.mjs";

export function errorReference(code, status, route) {
  const type = typeFor(code, status);
  const reference = referenceText(type, newIncidentCode());
  console.error(JSON.stringify({ reference, type, code: code || null, route: route || null, status, at: new Date().toISOString() }));
  return reference;
}
