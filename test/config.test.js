import { describe, it, expect } from 'vitest';
import { GROUP_1M, GROUP_10M, asBoolean, getCapsByTier } from '../src/config.js';

describe('asBoolean', () => {
  it('accepts booleans', () => {
    expect(asBoolean(true, false)).toBe(true);
    expect(asBoolean(false, true)).toBe(false);
  });

  it('accepts numbers 1 and 0', () => {
    expect(asBoolean(1, false)).toBe(true);
    expect(asBoolean(0, true)).toBe(false);
  });

  it('accepts case-insensitive strings and trims them', () => {
    expect(asBoolean('true', false)).toBe(true);
    expect(asBoolean(' TRUE ', false)).toBe(true);
    expect(asBoolean('1', false)).toBe(true);
    expect(asBoolean('false', true)).toBe(false);
    expect(asBoolean(' False ', true)).toBe(false);
    expect(asBoolean('0', true)).toBe(false);
  });

  it('returns the default for anything else', () => {
    expect(asBoolean('yes', true)).toBe(true);
    expect(asBoolean('yes', false)).toBe(false);
    expect(asBoolean(2, false)).toBe(false);
    expect(asBoolean(undefined, true)).toBe(true);
    expect(asBoolean(null, false)).toBe(false);
    expect(asBoolean({}, true)).toBe(true);
  });
});

describe('getCapsByTier', () => {
  it('rejects invalid tiers', () => {
    for (const tier of [0, -1, 2.5, NaN, '1']) {
      expect(() => getCapsByTier(tier)).toThrow(RangeError);
    }
  });

  it('maps tiers 1 and 2 to the low caps', () => {
    const low = { [GROUP_1M]: 250_000, [GROUP_10M]: 2_500_000 };
    expect(getCapsByTier(1)).toEqual(low);
    expect(getCapsByTier(2)).toEqual(low);
  });

  it('maps tier 3 and above to the high caps', () => {
    const high = { [GROUP_1M]: 1_000_000, [GROUP_10M]: 10_000_000 };
    expect(getCapsByTier(3)).toEqual(high);
    expect(getCapsByTier(10)).toEqual(high);
  });
});
