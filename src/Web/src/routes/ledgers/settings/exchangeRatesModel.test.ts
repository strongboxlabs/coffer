import { describe, expect, it } from 'vitest';

import { ApiError } from '@/lib/api';
import { NO_RATE_LABEL } from '@/lib/conversion';
import type { FxPair, FxPairSource, FxRate } from '@/lib/types';
import {
    PAGE_SIZE,
    addRateRefusal,
    coverageSentence,
    coveredThrough,
    missingDaysModel,
    missingSummary,
    neededByLine,
    pairKey,
    pairName,
    rateSourceOf,
    sourceOfPair,
} from './exchangeRatesModel';

// The Exchange rates section's pure rules (exchangeRatesModel), which the desktop's panel and the phone's
// share. Every currency, day and name here is invented.

const pair = (over: Partial<FxPair> = {}): FxPair => ({
    fromCurrency: 'EUR', toCurrency: 'USD', neededFor: ['net-worth'], neededFrom: '2026-03-03',
    fetchedFromDate: '2026-03-03', fetchedThroughDate: '2026-11-10', latestManualDate: null,
    coveredThroughDate: '2026-11-10', rateCount: 3, firstRateDate: '2026-03-03', missingDays: [], neededBy: [], ...over,
});

const source = (over: Partial<FxPairSource> = {}): FxPairSource => ({
    neededFor: 'net-worth', id: 'a1', name: 'Savings E', symbol: null, accountId: null, accountName: null, ...over,
});

describe('pair names', () => {
    it('keys a pair by both currencies and names it with an arrow', () => {
        expect(pairKey(pair())).toBe('EUR-USD');
        expect(pairName(pair())).toBe('EUR → USD');
        expect(PAGE_SIZE).toBe(50);
    });
});

describe('neededByLine', () => {
    it('names an account with its currency, and no second line', () => {
        expect(neededByLine(pair(), source())).toEqual({ kind: 'account', id: 'a1', label: 'Savings E (EUR)', note: null });
    });

    it('names a security with its symbol, the currency it is priced in, and the account holding it', () => {
        const line = neededByLine(pair(), source({
            neededFor: 'position', id: 's1', name: 'Fund A', symbol: 'FNDA', accountId: 'a2', accountName: 'Brokerage A',
        }));
        expect(line).toEqual({
            kind: 'position', id: 's1', label: 'Fund A (FNDA)', note: 'priced in EUR, held in Brokerage A (USD)',
        });
    });

    it('leaves out the holding account when none is named, and the symbol when it is the name', () => {
        const line = neededByLine(pair(), source({ neededFor: 'position', id: 's1', name: 'FNDA', symbol: 'FNDA' }));
        expect(line.label).toBe('FNDA');
        expect(line.note).toBe('priced in EUR');
    });

    it('names a benchmark with the returns it is drawn against', () => {
        const line = neededByLine(pair(), source({ neededFor: 'benchmark', id: 'b1', name: 'Fund B', symbol: 'FNDB' }));
        expect(line).toEqual({
            kind: 'benchmark', id: 'b1', label: 'Fund B (FNDB)', note: 'benchmark, drawn against USD returns',
        });
    });
});

describe('missingDaysModel', () => {
    it('is none when no day is missing', () => {
        expect(missingDaysModel(pair())).toEqual({ kind: 'none' });
    });

    it('says only the latest rate is needed for a pair with nothing stored and no day needed from', () => {
        const m = missingDaysModel(pair({
            neededFrom: null, firstRateDate: null, rateCount: 0, missingDays: [{ fromDate: '2026-11-12', throughDate: '2026-11-12' }],
        }));
        expect(m).toEqual({ kind: 'nothing-stored', headline: 'Today', note: 'only the latest rate is needed' });
    });

    it('says every day, from the first needed, for a pair with nothing stored', () => {
        const m = missingDaysModel(pair({
            firstRateDate: null, rateCount: 0, neededFrom: '2026-11-01', missingDays: [{ fromDate: '2026-11-01', throughDate: '2026-11-12' }],
        }));
        expect(m).toEqual({ kind: 'nothing-stored', headline: 'Every day', note: 'from Nov 1, 2026' });
    });

    it('counts the days across spans, and words each span', () => {
        const m = missingDaysModel(pair({
            missingDays: [
                { fromDate: '2026-10-31', throughDate: '2026-11-10' },
                { fromDate: '2026-11-12', throughDate: '2026-11-12' },
            ],
        }));
        expect(m).toEqual({
            kind: 'days', headline: '12 days', spans: [
                { key: '2026-10-31', text: 'Oct 31 to Nov 10, 2026' },
                { key: '2026-11-12', text: 'Nov 12, 2026' },
            ],
        });
    });

    it('says one day in the singular, and gives both years for a span that crosses one', () => {
        const one = missingDaysModel(pair({ missingDays: [{ fromDate: '2026-11-12', throughDate: '2026-11-12' }] }));
        expect(one).toMatchObject({ kind: 'days', headline: '1 day' });
        const crossing = missingDaysModel(pair({ missingDays: [{ fromDate: '2025-12-30', throughDate: '2026-01-02' }] }));
        expect(crossing).toMatchObject({ kind: 'days', headline: '4 days', spans: [{ text: 'Dec 30, 2025 to Jan 2, 2026' }] });
    });
});

describe('missingSummary', () => {
    const short = (n: number) => Array.from({ length: n }, (_, i) =>
        pair({ fromCurrency: `AA${i}`, missingDays: [{ fromDate: '2026-11-12', throughDate: '2026-11-12' }] }));

    it('is nothing when every pair is covered', () => {
        expect(missingSummary([pair(), pair({ fromCurrency: 'GBP' })], true, true)).toBeNull();
    });

    it('counts the short pairs among all, and says so in the singular for one pair', () => {
        expect(missingSummary([...short(2), pair({ fromCurrency: 'GBP' })], true, true)?.headline)
            .toBe('2 of 3 pairs have days with no rate.');
        expect(missingSummary([...short(1), pair({ fromCurrency: 'GBP' })], true, true)?.headline)
            .toBe('1 of 2 pairs has days with no rate.');
        expect(missingSummary(short(1), true, true)?.headline).toBe('The pair has days with no rate.');
    });

    it.each([
        [true, true, 'Add a rate for a missing day, or wait for the next fetch.'],
        [true, false, 'Add a rate for a missing day. Frankfurter is off for you on this ledger, so nothing fetches them.'],
        [false, true, 'Wait for the next fetch, or ask an owner or editor to add a rate for a missing day.'],
        [false, false, 'An owner or editor can add a rate for a missing day. Frankfurter is off for you on this ledger, so nothing fetches them.'],
    ])('says what fills a day, by role (can edit: %s) and by the Frankfurter switch (on: %s)', (canEdit, fetching, fill) => {
        const m = missingSummary(short(1), canEdit, fetching);
        expect(m?.detail).toBe(
            `On those days a total that combines the pair's currencies reads "${NO_RATE_LABEL}" instead of a figure. ${fill}`,
        );
    });

    it('does not say the fetch is off while the switch is still being read', () => {
        const m = missingSummary(short(1), true, undefined);
        expect(m?.detail).toContain('Add a rate for a missing day.');
        expect(m?.detail).not.toContain('Frankfurter is off');
    });
});

describe('the Source and Covered through cells', () => {
    it('names Frankfurter, marked when some days were typed, or Manual alone, or not fetched yet', () => {
        expect(sourceOfPair(pair())).toEqual({ kind: 'fetched', manual: false });
        expect(sourceOfPair(pair({ latestManualDate: '2026-11-07' }))).toEqual({ kind: 'fetched', manual: true });
        expect(sourceOfPair(pair({ fetchedThroughDate: null, latestManualDate: '2026-11-07' }))).toEqual({ kind: 'manual' });
        expect(sourceOfPair(pair({ fetchedThroughDate: null }))).toEqual({ kind: 'none' });
    });

    it('says whether the coverage was fetched or the latest entry, and nothing when there is none', () => {
        expect(coveredThrough(pair())).toEqual({ date: '2026-11-10', caption: 'fetched through' });
        expect(coveredThrough(pair({ latestManualDate: '2026-11-12', coveredThroughDate: '2026-11-12' })))
            .toEqual({ date: '2026-11-12', caption: 'latest entry' });
        expect(coveredThrough(pair({ coveredThroughDate: null }))).toBeNull();
    });

    it('marks a stored rate Manual, or names Frankfurter with the source it named', () => {
        const rate = (over: Partial<FxRate>): FxRate => ({ date: '2026-11-09', rate: 1, source: 'frankfurter', upstream: 'SRC', enteredByUserId: null, ...over });
        expect(rateSourceOf(rate({ source: 'manual', upstream: null }))).toEqual({ manual: true });
        expect(rateSourceOf(rate({}))).toEqual({ manual: false, title: 'Frankfurter names SRC as its source.' });
        expect(rateSourceOf(rate({ upstream: null }))).toEqual({ manual: false, title: undefined });
    });
});

describe('coverageSentence', () => {
    it('says how far the pair was fetched, the latest entry by hand, and from when it is needed', () => {
        expect(coverageSentence(pair({ latestManualDate: '2026-11-07' }))).toBe(
            'Fetched from Frankfurter for Mar 3, 2026 through Nov 10, 2026. '
            + 'Latest rate entered by hand: Nov 7, 2026. Needed from Mar 3, 2026.',
        );
    });

    it('says not fetched yet, and that only the latest rate is needed', () => {
        expect(coverageSentence(pair({ fetchedFromDate: null, fetchedThroughDate: null, neededFrom: null })))
            .toBe('Not fetched from Frankfurter yet. Only the latest rate is needed.');
    });
});

describe('addRateRefusal', () => {
    const refuse = (code: string) => new ApiError(422, 'Server detail.', code);
    const p = pair();

    it('names the pair and the day in each refusal the server answers', () => {
        expect(addRateRefusal(refuse('fx-rate-day-taken'), p, '2026-11-06'))
            .toBe('Nov 6, 2026 already has a EUR to USD rate. A stored rate is never changed or replaced, so pick a day with no rate.');
        expect(addRateRefusal(refuse('fx-rate-date-in-future'), p, '2026-11-06'))
            .toBe("Nov 6, 2026 has not begun yet in UTC, the server's day. A rate can be entered only for today or an earlier day.");
        expect(addRateRefusal(refuse('fx-rate-date-invalid'), p, '')).toBe('Enter the day the rate is for as a date.');
        expect(addRateRefusal(refuse('fx-rate-invalid'), p, '2026-11-06'))
            .toBe('A rate is a positive number: how much one EUR is worth in USD. This one is zero, negative or too large to store.');
        expect(addRateRefusal(refuse('fx-pair-not-needed'), p, '2026-11-06'))
            .toContain('This ledger no longer converts EUR into USD');
        expect(addRateRefusal(refuse('fx-rate-currency-invalid'), p, '2026-11-06'))
            .toBe('A rate converts one 3-letter currency into a different one.');
    });

    it('says "That day" when no day was typed, and falls back to the detail for a code it does not know', () => {
        expect(addRateRefusal(refuse('fx-rate-day-taken'), p, '')).toMatch(/^That day already has/);
        expect(addRateRefusal(refuse('something-new'), p, '2026-11-06')).toBe('Server detail.');
        expect(addRateRefusal(new Error('boom'), p, '2026-11-06')).toBe('boom');
    });
});
