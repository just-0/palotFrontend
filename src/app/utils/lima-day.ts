// Calendar days in Lima, whatever the time zone of the browser. Peru is UTC-5
// all year round.
export const LIMA_OFFSET = '-0500';
const OFFSET_MS = 5 * 3_600_000;

/** "YYYY-MM-DD" in Lima, moved by `shift` days. */
export function limaDay(date: string | number | Date, shift = 0): string {
  const ms = new Date(date).getTime() - OFFSET_MS + shift * 86_400_000;
  return isNaN(ms) ? '' : new Date(ms).toISOString().slice(0, 10);
}
