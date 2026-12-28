import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';

import { stubFetch, problem, type FetchStub, type StubbedCall } from '@/lib/annotations/fetchStub';
import { POSITIONS, SHAPE_CURRENCIES } from '@/lib/boundaryTestFixtures';
import { serverDayInputValue, shiftDateInputValue } from '@/lib/dates';
import type { FxPair, FxRate } from '@/lib/types';
import { LEDGER_ID, seedRole, testQueryClient } from '../structure/structureTestFixtures';
import { PAGE_SIZE } from './exchangeRatesModel';
import { useAddRate, usePairLatest, usePairRates, useExchangeRates } from './useExchangeRates';

// The Exchange rates section's read and write model (useExchangeRates, usePairRates, usePairLatest,
// useAddRate), which the desktop's panel and the phone's section share, the server mocked at fetch. Every
// currency, day and rate here is invented.

const pair = (over: Partial<FxPair> = {}): FxPair => ({
    fromCurrency: 'EUR', toCurrency: 'USD', neededFor: ['net-worth'], neededFrom: '2026-03-03',
    fetchedFromDate: '2026-03-03', fetchedThroughDate: '2026-11-10', latestManualDate: null,
    coveredThroughDate: '2026-11-10', rateCount: 3, firstRateDate: '2026-03-03', missingDays: [], neededBy: [], ...over,
});
const rate = (date: string, value: number, source: FxRate['source'] = 'frankfurter'): FxRate =>
    ({ date, rate: value, source, upstream: null, enteredByUserId: null });

let stub: FetchStub;
let stored: FxRate[];
beforeEach(() => {
    stored = [rate('2026-11-09', 1.1), rate('2026-11-07', 1.2, 'manual'), rate('2026-11-06', 1.3)];
    stub = stubFetch();
    stub
        .on('GET', /\/fx-rates$/, { reportingCurrency: 'USD', pairs: [pair(), pair({ fromCurrency: 'GBP' })] })
        .on('GET', /\/preferences\/quotes$/, { enabledProviders: ['frankfurter'] })
        .on('GET', /\/fx-rates\/[A-Z]{3}\/[A-Z]{3}$/, (call: StubbedCall) => {
            const before = call.search.get('before');
            const limit = Number(call.search.get('limit') ?? 100);
            const all = stored.filter((r) => before === null || r.date < before);
            const rates = all.slice(0, limit);
            return { fromCurrency: 'EUR', toCurrency: 'USD', rates, nextBefore: all.length > limit ? rates[rates.length - 1].date : null };
        })
        .on('POST', /\/fx-rates$/, (call: StubbedCall) => ({ ...(call.body as object), source: 'manual', upstream: null, enteredByUserId: null }));
});
afterEach(() => { vi.unstubAllGlobals(); });

function wrapperOf(role = 'owner') {
    const client = testQueryClient();
    seedRole(client, role);
    return {
        client,
        wrapper: ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
    };
}

describe('useExchangeRates', () => {
    it('reads the pairs the ledger needs, and whether the reader\'s Frankfurter switch is on', async () => {
        const { wrapper } = wrapperOf();
        const { result } = renderHook(() => useExchangeRates(LEDGER_ID), { wrapper });
        expect(result.current.fetching).toBeUndefined();
        await waitFor(() => expect(result.current.view?.pairs).toHaveLength(2));
        expect(result.current.view?.reportingCurrency).toBe('USD');
        await waitFor(() => expect(result.current.fetching).toBe(true));
        expect(result.current.canEdit).toBe(true);
    });

    it('opens and closes pairs\' rates by key, several at once', async () => {
        const { wrapper } = wrapperOf();
        const { result } = renderHook(() => useExchangeRates(LEDGER_ID), { wrapper });
        await waitFor(() => expect(result.current.view).toBeDefined());
        const [eur, gbp] = result.current.view!.pairs;
        act(() => { result.current.toggle(eur); });
        act(() => { result.current.toggle(gbp); });
        expect(result.current.isOpen(eur)).toBe(true);
        expect(result.current.isOpen(gbp)).toBe(true);
        act(() => { result.current.toggle(eur); });
        expect(result.current.isOpen(eur)).toBe(false);
        expect(result.current.isOpen(gbp)).toBe(true);
    });

    it('offers adding a rate to a reader who can edit only', async () => {
        const owner = renderHook(() => useExchangeRates(LEDGER_ID), { wrapper: wrapperOf('owner').wrapper });
        await waitFor(() => expect(owner.result.current.canEdit).toBe(true));
        const viewer = renderHook(() => useExchangeRates(LEDGER_ID), { wrapper: wrapperOf('viewer').wrapper });
        await waitFor(() => expect(viewer.result.current.view).toBeDefined());
        expect(viewer.result.current.canEdit).toBe(false);
        const p = viewer.result.current.view!.pairs[0];
        act(() => { viewer.result.current.startAdding(p); });
        expect(viewer.result.current.adding).toBeNull();
        act(() => { owner.result.current.startAdding(pair()); });
        expect(owner.result.current.adding?.fromCurrency).toBe('EUR');
    });
});

describe('usePairLatest', () => {
    it('reads the newest stored rate, one row of the first page', async () => {
        const { wrapper } = wrapperOf();
        const { result } = renderHook(() => usePairLatest(LEDGER_ID, pair()), { wrapper });
        await waitFor(() => expect(result.current.latest?.date).toBe('2026-11-09'));
        expect(stub.callsTo('GET', /\/fx-rates\/EUR\/USD$/)[0].search.get('limit')).toBe('1');
    });

    it('is null when no rate is stored', async () => {
        stored = [];
        const { wrapper } = wrapperOf();
        const { result } = renderHook(() => usePairLatest(LEDGER_ID, pair()), { wrapper });
        await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
        expect(result.current.latest).toBeNull();
    });
});

describe('usePairRates', () => {
    it('reads a page of fifty, newest first, and continues from the last day with Load more', async () => {
        stored = Array.from({ length: 60 }, (_, i) => {
            const d = new Date(Date.UTC(2026, 10, 30) - i * 86_400_000).toISOString().slice(0, 10);
            return rate(d, 1 + i / 1000);
        });
        const { wrapper } = wrapperOf();
        const { result } = renderHook(() => usePairRates(LEDGER_ID, pair({ rateCount: 60 })), { wrapper });
        await waitFor(() => expect(result.current.rates).toHaveLength(PAGE_SIZE));
        expect(result.current.hasMore).toBe(true);
        expect(stub.callsTo('GET', /\/fx-rates\/EUR\/USD$/)[0].search.get('limit')).toBe('50');
        await act(async () => { result.current.loadMore(); });
        await waitFor(() => expect(result.current.rates).toHaveLength(60));
        expect(result.current.hasMore).toBe(false);
        expect(stub.callsTo('GET', /\/fx-rates\/EUR\/USD$/)[1].search.get('before')).toBe(stored[PAGE_SIZE - 1].date);
    });

    it('lists what is stored, and has no more on one page', async () => {
        const { wrapper } = wrapperOf();
        const { result } = renderHook(() => usePairRates(LEDGER_ID, pair()), { wrapper });
        await waitFor(() => expect(result.current.rates.map((r) => r.date)).toEqual(['2026-11-09', '2026-11-07', '2026-11-06']));
        expect(result.current.hasMore).toBe(false);
    });
});

describe('useAddRate', () => {
    const today = serverDayInputValue();
    const yesterday = shiftDateInputValue(today, -1);
    const tomorrow = shiftDateInputValue(today, 1);

    function renderAdd(p = pair(), onDone = vi.fn()) {
        const { client, wrapper } = wrapperOf();
        return { client, onDone, ...renderHook(() => useAddRate(LEDGER_ID, p, onDone), { wrapper }) };
    }

    it('is unavailable until a valid day and a positive rate are given', async () => {
        const { result } = renderAdd();
        expect(result.current.unavailable).toBe(true);
        act(() => { result.current.setDate(yesterday); });
        expect(result.current.unavailable).toBe(true);
        act(() => { result.current.setRateText('0'); });
        expect(result.current.unavailable).toBe(true);
        act(() => { result.current.setRateText('-1.5'); });
        expect(result.current.unavailable).toBe(true);
        act(() => { result.current.setRateText('1.47'); });
        await waitFor(() => expect(result.current.dayQuery.isSuccess).toBe(true));
        expect(result.current.unavailable).toBe(false);
        expect(result.current.hint).toEqual({ kind: 'free' });
    });

    it('names the rate already stored on the day picked, and refuses to save over it', async () => {
        const { result } = renderAdd();
        act(() => { result.current.setDate('2026-11-07'); result.current.setRateText('1.47'); });
        await waitFor(() => expect(result.current.taken).not.toBeNull());
        expect(result.current.taken).toMatchObject({ date: '2026-11-07', rate: 1.2, source: 'manual' });
        expect(result.current.hint).toMatchObject({ kind: 'taken' });
        expect(result.current.unavailable).toBe(true);
        await act(async () => { result.current.submit(); });
        expect(stub.callsTo('POST', /\/fx-rates$/)).toHaveLength(0);
    });

    it('refuses a day after the server\'s, before it asks about it', async () => {
        const { result } = renderAdd();
        act(() => { result.current.setDate(tomorrow); result.current.setRateText('1.47'); });
        expect(result.current.inFuture).toBe(true);
        expect(result.current.hint).toEqual({ kind: 'future' });
        expect(result.current.unavailable).toBe(true);
        expect(result.current.today).toBe(today);
    });

    it('says nothing is known about a day until it has been looked up', () => {
        const { result } = renderAdd();
        expect(result.current.hint).toEqual({ kind: 'default' });
        expect(result.current.dayQuery.fetchStatus).toBe('idle');
    });

    it('saves the pair, the day and the rate typed, re-reads every converted figure and closes', async () => {
        const { result, onDone, client } = renderAdd();
        const invalidate = vi.spyOn(client, 'invalidateQueries');
        act(() => { result.current.setDate(yesterday); result.current.setRateText('1.47'); });
        await waitFor(() => expect(result.current.unavailable).toBe(false));
        await act(async () => { result.current.submit(); });
        await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
        expect(stub.callsTo('POST', /\/fx-rates$/)[0].body).toEqual({
            fromCurrency: 'EUR', toCurrency: 'USD', date: yesterday, rate: 1.47,
        });
        expect(invalidate.mock.calls.map((c) => (c[0] as { queryKey: unknown }).queryKey)).toContainEqual(['fx-rates', LEDGER_ID]);
    });

    it('keeps the dialog open and names the refusal, with the day that was sent', async () => {
        stub.on('POST', /\/fx-rates$/, problem(422, 'Detail.', 'fx-rate-day-taken'));
        const { result, onDone } = renderAdd();
        act(() => { result.current.setDate(yesterday); result.current.setRateText('1.47'); });
        await waitFor(() => expect(result.current.unavailable).toBe(false));
        await act(async () => { result.current.submit(); });
        await waitFor(() => expect(result.current.refusal).not.toBeNull());
        expect(result.current.refusal).toContain('already has a EUR to USD rate');
        expect(onDone).not.toHaveBeenCalled();
    });

    // A rate is typed and sent as typed: no currency's places round it (it is a unit price of one
    // currency in another, not an amount), over every shape of the boundary matrix.
    describe.each(Object.keys(SHAPE_CURRENCIES))('a rate into %s', (to) => {
        const typed = [
            ...POSITIONS.flatMap((p) => [p.buyPrice, p.quantity]),
            // Production shapes: a sum of doubles is inexact, a half unit lands on a place.
            '1.005', '12.345', '1234.5', '1.2345', '0.0067',
        ];
        it.each(typed)('sends %s as typed', async (text) => {
            const { result, onDone } = renderAdd(pair({ fromCurrency: 'EUR', toCurrency: to }));
            act(() => { result.current.setDate(yesterday); result.current.setRateText(text); });
            await waitFor(() => expect(result.current.unavailable).toBe(false));
            await act(async () => { result.current.submit(); });
            await waitFor(() => expect(onDone).toHaveBeenCalled());
            const body = stub.callsTo('POST', /\/fx-rates$/)[0].body as { rate: number; toCurrency: string };
            expect(body.rate).toBe(Number(text));
            expect(body.toCurrency).toBe(to);
        });
    });
});
