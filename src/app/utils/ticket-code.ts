// The code printed as a barcode on the entry ticket and read back at the exit.
//
//   PL<id_playa><A|M><id>     PL17A345 = playa 17, auto 345
//
// Autos and motos live in different tables and their ids collide, so the
// letter is part of the identity. Letters and digits only: a scanner types
// like a US keyboard, and on a Spanish Windows any symbol (a dash, a slash)
// would come out as a different character.

export interface TicketCode {
  idPlaya: number;
  kind: 'auto' | 'moto';
  id: number;
}

const TICKET_CODE = /^PL(\d{1,9})([AM])(\d{1,12})$/i;

/** A ticket code at the end of a longer text (keys typed before the scan). */
const TRAILING_TICKET_CODE = /PL\d{1,9}[AM]\d{1,12}$/i;

export function buildTicketCode({ idPlaya, kind, id }: TicketCode): string {
  return `PL${idPlaya}${kind === 'moto' ? 'M' : 'A'}${id}`;
}

/** Upper or lower case (Caps Lock inverts a scan); spaces are ignored. */
export function parseTicketCode(value: unknown): TicketCode | null {
  const match = TICKET_CODE.exec(String(value ?? '').replace(/\s/g, ''));
  if (!match) return null;
  return {
    idPlaya: Number(match[1]),
    kind: match[2].toUpperCase() === 'M' ? 'moto' : 'auto',
    id: Number(match[3]),
  };
}

/** Where the ticket code that ends `text` starts, or -1 if there is none. */
export function trailingTicketCodeIndex(text: string): number {
  return text.search(TRAILING_TICKET_CODE);
}
