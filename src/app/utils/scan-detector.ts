import {
  TicketCode,
  parseTicketCode,
  trailingTicketCodeIndex,
} from './ticket-code';

/** Longest pause between two keys of the same scan. People type slower. */
const MAX_KEY_GAP_MS = 60;

/** Longer than any ticket code; keeps a held-down key from growing the buffer. */
const MAX_BUFFERED_KEYS = 64;

/** Keys a scanner sends around the characters, which are not text. */
const IGNORED_KEYS = new Set(['Shift', 'CapsLock']);

interface BufferedKey<T> {
  char: string;
  snapshot: T;
}

export interface Scan<T> {
  ticket: TicketCode;
  /** The snapshot passed with the first character of the code. */
  before: T;
}

/**
 * Tells a ticket scan from a person typing. A USB scanner is a keyboard that
 * types very fast and ends with Enter, so a scan is a valid ticket code whose
 * keys, Enter included, came at most MAX_KEY_GAP_MS apart.
 *
 * It knows nothing about the DOM: the caller passes each keydown's key and
 * time, plus a snapshot of whatever it wants back if this key turns out to be
 * the start of a scan.
 */
export class ScanDetector<T = void> {
  private keys: BufferedKey<T>[] = [];
  private lastKeyAt = -Infinity;

  /** Returns the scan when this key is the Enter that completes one. */
  keydown(key: string, at: number, snapshot: T): Scan<T> | null {
    if (IGNORED_KEYS.has(key)) return null;

    if (at - this.lastKeyAt > MAX_KEY_GAP_MS) this.keys = [];
    this.lastKeyAt = at;

    if (key === 'Enter') {
      const scan = this.readScan();
      this.keys = [];
      return scan;
    }

    if (key.length !== 1) {
      // Tab, Backspace, an arrow...: not something a ticket scan contains.
      this.keys = [];
      return null;
    }

    this.keys.push({ char: key, snapshot });
    if (this.keys.length > MAX_BUFFERED_KEYS) this.keys.shift();
    return null;
  }

  private readScan(): Scan<T> | null {
    const text = this.keys.map((k) => k.char).join('');
    const start = trailingTicketCodeIndex(text);
    if (start === -1) return null;
    const ticket = parseTicketCode(text.slice(start));
    return ticket && { ticket, before: this.keys[start].snapshot };
  }
}
