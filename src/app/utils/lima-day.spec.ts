import { limaDay } from './lima-day';

describe('limaDay', () => {
  it('changes at midnight in Lima (05:00 UTC), not at midnight UTC', () => {
    expect(limaDay('2026-12-16T01:37:00.000Z')).toBe('2026-12-15');
    expect(limaDay('2026-12-16T04:59:59.999Z')).toBe('2026-12-15');
    expect(limaDay('2026-12-16T05:00:00.000Z')).toBe('2026-12-16');
  });

  it('moves over month and year ends', () => {
    expect(limaDay('2027-01-01T12:00:00.000Z', -1)).toBe('2026-12-31');
  });

  it('has no day for a date that is not valid', () => {
    expect(limaDay('')).toBe('');
  });
});
