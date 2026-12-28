import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';

import { ApiError } from '@/lib/api';
import { stubFetch, problem, type FetchStub, type StubbedCall } from '@/lib/annotations/fetchStub';
import type { Benchmark } from '@/lib/types';
import { LEDGER_ID, testQueryClient } from '../structure/structureTestFixtures';
import { MAX_BENCHMARKS, benchmarkLabel, refusalText, useLedgerBenchmarks } from './useLedgerBenchmarks';

// The ledger's benchmarks, read and written (useLedgerBenchmarks), which the desktop's section and the
// phone's share, the server mocked at fetch. Every fund and symbol is invented.

const bench = (n: number, over: Partial<Benchmark> = {}): Benchmark => ({
    id: `b-${n}`, symbol: `SF${n}`, name: `Sample Fund ${n}`, currencyCode: 'USD', position: n, availability: null, ...over,
});

let stub: FetchStub;
let stored: Benchmark[];
beforeEach(() => {
    stored = [bench(1), bench(2)];
    stub = stubFetch();
    stub
        .on('GET', /\/benchmarks$/, () => stored)
        .on('POST', /\/benchmarks$/, (call: StubbedCall) => {
            const added = bench(stored.length + 1, { symbol: (call.body as { symbol: string }).symbol });
            stored = [...stored, added];
            return added;
        })
        .on('DELETE', /\/benchmarks\/[^/]+$/, (call: StubbedCall) => {
            const id = call.path.split('/').pop();
            stored = stored.filter((b) => b.id !== id);
            return undefined;
        });
});
afterEach(() => { vi.unstubAllGlobals(); });

function render(over: { canEdit?: boolean; yahooOn?: boolean | undefined } = {}) {
    const client = testQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const opts = { canEdit: over.canEdit ?? true, yahooOn: 'yahooOn' in over ? over.yahooOn : true };
    return renderHook(() => useLedgerBenchmarks(LEDGER_ID, opts), { wrapper });
}

describe('useLedgerBenchmarks', () => {
    it('reads the benchmarks, and counts them against the cap of three', async () => {
        const { result } = render();
        expect(result.current.loading).toBe(true);
        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.benchmarks.map((b) => b.symbol)).toEqual(['SF1', 'SF2']);
        expect(MAX_BENCHMARKS).toBe(3);
        expect(result.current.atCap).toBe(false);
        expect(result.current.hint).toEqual({ kind: 'count', used: 2, max: 3 });
        expect(result.current.canAdd).toBe(true);
    });

    it('offers a viewer no add', async () => {
        const { result } = render({ canEdit: false });
        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.canAdd).toBe(false);
        expect(result.current.canRemove).toBe(false);
    });

    it('is unavailable with Yahoo off, and while the opt-in is not yet read, with the reason only for off', async () => {
        const off = render({ yahooOn: false });
        await waitFor(() => expect(off.result.current.loading).toBe(false));
        expect(off.result.current.unavailable).toBe(true);
        expect(off.result.current.hint).toEqual({ kind: 'yahoo-off' });

        const unread = render({ yahooOn: undefined });
        await waitFor(() => expect(unread.result.current.loading).toBe(false));
        expect(unread.result.current.unavailable).toBe(true);
        expect(unread.result.current.hint).toEqual({ kind: 'count', used: 2, max: 3 });
    });

    it('is unavailable at three, saying so before Yahoo\'s state', async () => {
        stored = [bench(1), bench(2), bench(3)];
        const { result } = render({ yahooOn: false });
        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.atCap).toBe(true);
        expect(result.current.unavailable).toBe(true);
        expect(result.current.hint).toEqual({ kind: 'cap' });
    });

    it('sends the symbol trimmed and upper-cased, clears the field and re-reads the list', async () => {
        const { result } = render();
        await waitFor(() => expect(result.current.loading).toBe(false));
        act(() => { result.current.setSymbol('  swf '); });
        expect(result.current.typed).toBe('SWF');
        await act(async () => { result.current.submit(); });
        await waitFor(() => expect(result.current.benchmarks).toHaveLength(3));
        expect(stub.callsTo('POST', /\/benchmarks$/)[0].body).toEqual({ symbol: 'SWF' });
        expect(result.current.symbol).toBe('');
    });

    it('sends nothing for an empty symbol, or while unavailable', async () => {
        const { result } = render({ yahooOn: false });
        await waitFor(() => expect(result.current.loading).toBe(false));
        act(() => { result.current.setSymbol('SWF'); });
        await act(async () => { result.current.submit(); });
        expect(stub.callsTo('POST', /\/benchmarks$/)).toHaveLength(0);

        const on = render();
        await waitFor(() => expect(on.result.current.loading).toBe(false));
        await act(async () => { on.result.current.submit(); });
        expect(stub.callsTo('POST', /\/benchmarks$/)).toHaveLength(0);
    });

    it('marks a refusal about the symbol, and not one about the moment, and keeps the symbol that was sent', async () => {
        stub.on('POST', /\/benchmarks$/, problem(422, 'Detail.', 'benchmark-is-index'));
        const { result } = render();
        await waitFor(() => expect(result.current.loading).toBe(false));
        act(() => { result.current.setSymbol('idx'); });
        await act(async () => { result.current.submit(); });
        await waitFor(() => expect(result.current.addCode).toBe('benchmark-is-index'));
        expect(result.current.symbolInvalid).toBe(true);
        expect(result.current.sentSymbol).toBe('IDX');
        expect(refusalText(result.current.addRefusal, result.current.sentSymbol)).toContain('IDX is an index, not a fund.');

        stub.on('POST', /\/benchmarks$/, problem(422, 'Detail.', 'rate-limited'));
        await act(async () => { result.current.submit(); });
        await waitFor(() => expect(result.current.addCode).toBe('rate-limited'));
        expect(result.current.symbolInvalid).toBe(false);
    });

    it('asks which one to remove, deletes it and closes the ask', async () => {
        const { result } = render();
        await waitFor(() => expect(result.current.loading).toBe(false));
        act(() => { result.current.setRemoving(result.current.benchmarks[0]); });
        expect(result.current.removing?.id).toBe('b-1');
        await act(async () => { result.current.confirmRemove(); });
        await waitFor(() => expect(result.current.benchmarks.map((b) => b.id)).toEqual(['b-2']));
        expect(stub.callsTo('DELETE', /\/benchmarks\/b-1$/)).toHaveLength(1);
        expect(result.current.removing).toBeNull();
    });

    it('confirms nothing when nothing is being removed', async () => {
        const { result } = render();
        await waitFor(() => expect(result.current.loading).toBe(false));
        await act(async () => { result.current.confirmRemove(); });
        expect(stub.callsTo('DELETE', /\/benchmarks\//)).toHaveLength(0);
    });
});

describe('the benchmark sentences', () => {
    it('names the symbol in each refusal the server answers, and falls back to the detail for another', () => {
        const refusal = (code: string, detail = 'Server detail.') => new ApiError(422, detail, code);
        expect(refusalText(refusal('benchmark-symbol-invalid'), 'X')).toBe('Enter a Yahoo Finance symbol for a fund or ETF, such as VT.');
        expect(refusalText(refusal('benchmark-already-added'), 'X')).toBe("X is already one of this ledger's benchmarks.");
        expect(refusalText(refusal('benchmark-limit-reached'), 'X')).toBe('A ledger keeps up to three benchmarks. Remove one to add another.');
        expect(refusalText(refusal('fetch-failed'), 'X')).toContain('Coffer could not reach Yahoo Finance to check X.');
        expect(refusalText(refusal('something-new'), 'X')).toBe('Server detail.');
    });

    it('labels a fund by its name and symbol, or the symbol alone', () => {
        expect(benchmarkLabel(bench(1))).toBe('Sample Fund 1 (SF1)');
        expect(benchmarkLabel(bench(1, { name: 'SF1' }))).toBe('SF1');
    });
});
