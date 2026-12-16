// The one plate standard of the system, mirrored from palot-backend
// (src/utils/plate.js).
//
// Several real formats coexist ("XXX-231", "XX-1234", motos "1234-XX") and
// the camera is a plain text reader, so nobody can tell where a dash belongs.
// Therefore:
//
//   - STORED = DISPLAYED: the clean plate. Upper case, no spaces, only A-Z,
//     0-9 and the dash, with the dash kept exactly where it was read or
//     typed. A dash is never inserted and never removed.
//   - MATCHING uses the key: the clean plate without dashes. "V1S-209",
//     "V1S209" and "v1s 209" are the same vehicle.

export const PLATE_MIN_LENGTH = 5;
export const PLATE_MAX_LENGTH = 8;
export const INVALID_PLATE_MESSAGE = `La placa debe tener entre ${PLATE_MIN_LENGTH} y ${PLATE_MAX_LENGTH} letras o números`;

/**
 * The plate as it is stored and shown: "v1s-209 " gives "V1S-209" and
 * "v1s 209" gives "V1S209". Repeated dashes collapse into one and a leading
 * or trailing dash is dropped.
 */
export function cleanPlate(value: unknown): string {
  return String(value ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-|-$/g, '');
}

/** What two plates are compared by: the clean plate without dashes. */
export function plateKey(value: unknown): string {
  return cleanPlate(value).replace(/-/g, '');
}

/** No national pattern is enforced; only the length of the key is checked. */
export function isValidPlate(value: unknown): boolean {
  const length = plateKey(value).length;
  return length >= PLATE_MIN_LENGTH && length <= PLATE_MAX_LENGTH;
}

/**
 * Does `query` (typed any way: "v1s-209", "V1S209", "v1s 209") match the
 * plate? An empty query, or one with no letter or digit, matches nothing.
 */
export function plateMatches(plate: unknown, query: unknown): boolean {
  const wanted = plateKey(query);
  return wanted.length > 0 && plateKey(plate).includes(wanted);
}
