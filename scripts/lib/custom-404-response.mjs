export const BRANDED_404_MARKER = 'not on the wire';

/** True when the response is HTTP 404 and the body is the branded wirelocal page. */
export function isBranded404Response(rawResponse) {
  const firstLine = rawResponse.split(/\r?\n/, 1)[0] ?? '';
  if (!/\b404\b/.test(firstLine)) {
    return false;
  }
  if (/nginx\//i.test(rawResponse)) {
    return false;
  }
  return rawResponse.includes(BRANDED_404_MARKER);
}

/** Vacuous predicate from the original PR #1 check (`grep -qi 'not found'`). */
export function isVacuousLegacy404Response(rawResponse) {
  const firstLine = rawResponse.split(/\r?\n/, 1)[0] ?? '';
  return /\b404\b/.test(firstLine) && /not found/i.test(rawResponse);
}
