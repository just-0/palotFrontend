import { ScanDetector } from './scan-detector';

describe('ScanDetector', () => {
  let detector: ScanDetector<string>;
  let now: number;
  /** What the focused field holds; each key sees it as it was before the key. */
  let field: string;

  beforeEach(() => {
    detector = new ScanDetector<string>();
    now = 1000;
    field = '';
  });

  /** Presses the keys `gap` ms apart and returns the last key's result. */
  function press(keys: string[], gap: number) {
    let result = null;
    for (const key of keys) {
      now += gap;
      result = detector.keydown(key, now, field);
      if (key.length === 1) field += key;
    }
    return result;
  }

  const auto345 = { idPlaya: 17, kind: 'auto' as const, id: 345 };

  it('detects a fast code followed by Enter', () => {
    expect(press([...'PL17A345', 'Enter'], 8)?.ticket).toEqual(auto345);
  });

  it('accepts a slow scanner, up to 60 ms between keys', () => {
    expect(press([...'PL17A345', 'Enter'], 60)?.ticket).toEqual(auto345);
    expect(press([...'PL17A345', 'Enter'], 61)).toBeNull();
  });

  it('ignores a person typing the same code', () => {
    expect(press([...'PL17A345', 'Enter'], 150)).toBeNull();
  });

  it('ignores an Enter pressed some time after the code', () => {
    press([...'PL17A345'], 8);
    expect(press(['Enter'], 500)).toBeNull();
  });

  it('ignores fast text that is not a ticket code', () => {
    expect(press([...'7750182000123', 'Enter'], 8)).toBeNull();
    expect(press(['Enter'], 8)).toBeNull();
  });

  it('reads a code typed with Caps Lock on', () => {
    expect(press([...'pl17a345', 'Enter'], 8)?.ticket).toEqual(auto345);
  });

  it('ignores the Shift presses a scanner sends for capitals', () => {
    const keys = ['Shift', 'P', 'Shift', 'L', '1', '7', 'Shift', 'A', '3', '4', '5', 'Enter'];
    expect(press(keys, 10)?.ticket).toEqual(auto345);
  });

  it('gives back the text typed before the scan', () => {
    press([...'V1S'], 180);
    now += 400;
    const scan = press([...'PL17A345', 'Enter'], 8);
    expect(scan?.ticket).toEqual(auto345);
    expect(scan?.before).toBe('V1S');
  });

  it('separates the code from text typed right before it', () => {
    const scan = press([...'V1SPL17A345', 'Enter'], 20);
    expect(scan?.ticket).toEqual(auto345);
    expect(scan?.before).toBe('V1S');
  });

  it('does not join a code across an editing key', () => {
    expect(press([...'PL17', 'Backspace', ...'A345', 'Enter'], 8)).toBeNull();
  });

  it('detects one scan after another, and only once each', () => {
    expect(press([...'PL17A345', 'Enter'], 8)?.ticket).toEqual(auto345);
    expect(press(['Enter'], 8)).toBeNull();
    expect(press([...'PL17M9', 'Enter'], 8)?.ticket).toEqual({ idPlaya: 17, kind: 'moto', id: 9 });
  });

  it('still reads a scan after a key has been held down', () => {
    press(Array(500).fill('0'), 30);
    expect(press([...'PL17A345', 'Enter'], 8)?.ticket).toEqual(auto345);
  });
});
