import { describe, expect, it } from 'vitest';

import {
  formatDuration,
  formatMoney,
  formatServicePrice,
  minorToPriceInput,
  parsePriceToMinor,
} from './format';

const labels = { from: (p: string) => `od ${p}`, onRequest: 'Cena do ustalenia' };
const nbsp = (s: string) => s.replace(/\u00a0/g, ' ');

describe('price formatting', () => {
  it('formats PLN in Polish, without decimals for whole amounts', () => {
    expect(nbsp(formatMoney(12000, 'PLN', 'pl'))).toBe('120 zł');
    expect(nbsp(formatMoney(12050, 'PLN', 'pl'))).toBe('120,50 zł');
  });

  it('applies the price type', () => {
    expect(
      nbsp(formatServicePrice({ priceType: 'FROM', priceMinor: 9900 }, 'PLN', 'pl', labels)),
    ).toBe('od 99 zł');
    expect(
      formatServicePrice({ priceType: 'ON_REQUEST', priceMinor: null }, 'PLN', 'pl', labels),
    ).toBe('Cena do ustalenia');
  });

  it('parses typed prices into minor units', () => {
    expect(parsePriceToMinor('120')).toBe(12000);
    expect(parsePriceToMinor('120,5')).toBe(12050);
    expect(parsePriceToMinor(' 120.05 ')).toBe(12005);
    expect(parsePriceToMinor('0,1')).toBe(10);
    for (const bad of ['', 'abc', '1,234', '-5', '12,345', '1 000'])
      expect(parsePriceToMinor(bad)).toBeNull();
  });

  it('round-trips minor units through the edit field', () => {
    for (const minor of [0, 5, 12000, 12050, 12005]) {
      expect(parsePriceToMinor(minorToPriceInput(minor, 'pl'))).toBe(minor);
      expect(parsePriceToMinor(minorToPriceInput(minor, 'en'))).toBe(minor);
    }
  });
});

describe('formatDuration', () => {
  it.each([
    [45, '45 min'],
    [60, '1 h'],
    [90, '1 h 30 min'],
    [600, '10 h'],
  ])('%i → %s', (min, text) => expect(formatDuration(min)).toBe(text));
});
