import { buildTicketCode, parseTicketCode } from './ticket-code';

describe('ticket code', () => {
  it('builds a code for an auto and for a moto with the same id', () => {
    expect(buildTicketCode({ idPlaya: 17, kind: 'auto', id: 345 })).toBe('PL17A345');
    expect(buildTicketCode({ idPlaya: 17, kind: 'moto', id: 345 })).toBe('PL17M345');
  });

  it('reads back what it builds', () => {
    for (const kind of ['auto', 'moto'] as const) {
      const ticket = { idPlaya: 3, kind, id: 1048576 };
      expect(parseTicketCode(buildTicketCode(ticket))).toEqual(ticket);
    }
  });

  it('ignores case and spaces', () => {
    const ticket = { idPlaya: 17, kind: 'auto' as const, id: 345 };
    expect(parseTicketCode('pl17a345')).toEqual(ticket);
    expect(parseTicketCode(' PL17 A345 ')).toEqual(ticket);
  });

  it('rejects anything else', () => {
    for (const value of ['', null, undefined, 'ABC-123', '17A345', 'PL17X345', 'PLA345', 'PL17A', 'PL17A345B', 'XPL17A345']) {
      expect(parseTicketCode(value)).withContext(String(value)).toBeNull();
    }
  });
});
