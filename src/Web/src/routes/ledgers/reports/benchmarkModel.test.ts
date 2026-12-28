import { describe, expect, it } from 'vitest';

import type { Benchmark } from '@/lib/types';

import { benchmarkAddersText, benchmarkChoices, benchmarkUnavailableText } from './benchmarkModel';

// The Benchmark control as data (ADR-0114 D1). Every symbol and name is invented.

const DRAWABLE = { unavailableReason: null, noRatesInto: [] as string[] };
const fund = (over: Partial<Benchmark> & Pick<Benchmark, 'id' | 'symbol'>): Benchmark => ({
    name: `Fund ${over.symbol}`, currencyCode: 'USD', position: 1, availability: DRAWABLE, ...over,
});
const A = fund({ id: 'b-a', symbol: 'AAA' });
const B = fund({ id: 'b-b', symbol: 'BBB', currencyCode: 'EUR' });

describe('why a benchmark cannot be drawn', () => {
    it('says no history is stored, with and without the provider being off', () => {
        const off = fund({ id: 'x', symbol: 'XXX', availability: { unavailableReason: 'yahoo-off', noRatesInto: [] } });
        const none = fund({ id: 'y', symbol: 'YYY', availability: { unavailableReason: 'no-history', noRatesInto: [] } });
        expect(benchmarkUnavailableText(off, 'USD')).toMatch(/off for you on this ledger/);
        expect(benchmarkUnavailableText(none, 'USD')).toBe('No history is stored for it yet. It is fetched with the next refresh.');
    });

    it('says no rate is stored only when the series is in another currency and the server says so', () => {
        const noRate = fund({ id: 'z', symbol: 'ZZZ', currencyCode: 'EUR', availability: { unavailableReason: null, noRatesInto: ['USD'] } });
        expect(benchmarkUnavailableText(noRate, 'USD'))
            .toBe('Priced in EUR, and these lines are in USD. No EUR → USD rate is stored, so it cannot be converted.');
        expect(benchmarkUnavailableText(noRate, 'EUR')).toBeNull();
        expect(benchmarkUnavailableText(noRate, undefined)).toBeNull();
    });

    it('says nothing when the list has not said', () => {
        const unknown = { ...A, availability: undefined } as unknown as Benchmark;
        expect(benchmarkUnavailableText(unknown, 'USD')).toBeNull();
    });
});

describe('the benchmark choices', () => {
    it('lists None and the ledger\'s benchmarks in their order, marking the pick', () => {
        const c = benchmarkChoices([A, B], 'BBB', 'USD', true);
        expect(c.shown).toBe('Fund BBB (BBB)');
        expect(c.noneActive).toBe(false);
        expect(c.choices.map((x) => [x.symbol, x.active])).toEqual([['AAA', false], ['BBB', true]]);
        expect(c.removed).toBe(false);
    });

    it('says None when nothing is picked', () => {
        const c = benchmarkChoices([A], undefined, 'USD', true);
        expect([c.shown, c.noneActive, c.removed]).toEqual(['None', true, false]);
    });

    it('lists a benchmark that cannot be drawn with its reason', () => {
        const none = fund({ id: 'y', symbol: 'YYY', availability: { unavailableReason: 'no-history', noRatesInto: [] } });
        const c = benchmarkChoices([A, none], undefined, 'USD', true);
        expect(c.choices.map((x) => x.unavailable === null)).toEqual([true, false]);
    });

    it('calls a picked symbol the list does not hold removed, only once the list has answered', () => {
        const loaded = benchmarkChoices([A], 'GONE', 'USD', true);
        expect(loaded.removed).toBe(true);
        expect(loaded.shown).toBe('GONE');
        expect(benchmarkChoices([], 'GONE', 'USD', false).removed).toBe(false);
    });

    it('says who adds a benchmark', () => {
        expect(benchmarkAddersText(true)).toBe('Add one in ');
        expect(benchmarkAddersText(false)).toBe('An owner or editor adds them in ');
    });
});
