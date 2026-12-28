import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import { fetchInvestmentIncomeLinesCsv } from '@/lib/api';
import { stubFetch } from '@/lib/annotations/fetchStub';
import type { ReportSpec } from '@/types/report';

import { exportTooLarge, EXPORT_TOO_LARGE_DETAIL, page } from './reportLinesTestFixtures';
import { useCsvExport, useReportCsvItems } from './useCsvExport';

// The CSV exports the desktop's Export menu, the drill panel and the investment side panels share
// (and the phone's actions sheet will): one press is one file, a failure is of the question it was
// asked of, and the files' bytes are the same whoever asks. The server mocked at fetch. Every name
// and figure is invented.

const LEDGER = 'ledger-1';
const SPEC = {
    measure: 'Spending', groupBy: 'Category', bucket: 'Month', dateMode: 'Sliding', windowCount: 1, windowUnit: 'Year',
    windowAlign: true, view: 'table',
} as ReportSpec;
const INCOME = {
    kind: 'investment-income', measure: 'Spending', groupBy: 'Category', bucket: 'Quarter', dateMode: 'Sliding',
    windowCount: 1, windowUnit: 'Year', windowAlign: true, grouping: 'Category', view: 'table',
} as ReportSpec;

let saved: { name: string; blob: Blob }[] = [];
beforeEach(() => {
    saved = [];
    const blobs: Blob[] = [];
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: (b: Blob) => { blobs.push(b); return `blob:${blobs.length}`; } });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: () => undefined });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
        saved.push({ name: this.download, blob: blobs[Number(this.getAttribute('href')!.slice('blob:'.length)) - 1]! });
    });
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

// The bytes as text, the byte-order mark kept (a text reader drops it).
const textOf = (blob: Blob) => new Promise<string>((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(new TextDecoder('utf-8', { ignoreBOM: true }).decode(r.result as ArrayBuffer));
    r.readAsArrayBuffer(blob);
});

function wrapper() {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

describe('useCsvExport', () => {
    it('saves a string as a CSV with its byte-order mark, and a blob as it is, under the name given', async () => {
        const { result } = renderHook(() => useCsvExport('q-1'));

        await act(() => result.current.run('Could not export.', () => ({ content: 'Category,Total\r\nCategory A,12.34\r\n', fileName: 'a.csv' })));
        await act(() => result.current.run('Could not export.', () => ({ content: new Blob(['x,y']), fileName: 'b.csv' })));

        expect(saved.map((s) => s.name)).toEqual(['a.csv', 'b.csv']);
        expect(await textOf(saved[0]!.blob)).toBe('\uFEFFCategory,Total\r\nCategory A,12.34\r\n');
        expect(await textOf(saved[1]!.blob)).toBe('x,y');
        expect(result.current.failure).toBeNull();
    });

    it('holds busy until the work settles, whatever changes meanwhile', async () => {
        const { result } = renderHook(() => useCsvExport('q-1'));
        let release: (f: { content: string; fileName: string }) => void = () => undefined;
        const held = new Promise<{ content: string; fileName: string }>((resolve) => { release = resolve; });

        let done: Promise<void> = Promise.resolve();
        act(() => { done = result.current.run('Could not export.', () => held); });
        expect(result.current.busy).toBe(true);

        await act(async () => { release({ content: 'a', fileName: 'a.csv' }); await done; });
        expect(result.current.busy).toBe(false);
        expect(saved).toHaveLength(1);
    });

    it('says a failure in the error\'s own words, or the fallback when it has none, and clears it at the next press', async () => {
        const { result } = renderHook(() => useCsvExport('q-1'));

        await act(() => result.current.run('Could not export the table.', () => { throw new Error('Too large.'); }));
        expect(result.current.failure).toBe('Too large.');
        await act(() => result.current.run('Could not export the table.', () => { throw 'nothing to say'; }));
        expect(result.current.failure).toBe('Could not export the table.');

        await act(() => result.current.run('Could not export the table.', () => ({ content: 'a', fileName: 'a.csv' })));
        expect(result.current.failure).toBeNull();
    });

    it('says a failure only while the question it was of is on screen, and never one that arrives after the change', async () => {
        const { result, rerender } = renderHook(({ q }) => useCsvExport(q), { initialProps: { q: 'q-1' } });
        let release: () => void = () => undefined;
        const held = new Promise<never>((_, reject) => { release = () => reject(new Error('Too large.')); });

        let done: Promise<void> = Promise.resolve();
        act(() => { done = result.current.run('Could not export.', () => held); });
        // A setting the server reads changes while the export is in flight: its failure is of the old question.
        rerender({ q: 'q-2' });
        await act(async () => { release(); await done; });
        expect(result.current.failure).toBeNull();

        rerender({ q: 'q-1' });
        expect(result.current.failure).toBe('Too large.');
    });
});

describe('useReportCsvItems', () => {
    const items = (opts: Partial<Parameters<typeof useReportCsvItems>[0]> = {}) => renderHook(
        () => useReportCsvItems({
            ledgerId: LEDGER, question: 'q-1', open: true,
            table: { fileName: 'Report A - table.csv', build: () => 'Category,Total\r\nCategory A,12.34\r\n' },
            transactions: { fileName: 'Report A - transactions.csv', spec: SPEC, count: 1042 },
            ...opts,
        }),
        { wrapper: wrapper() },
    );

    it('lists the table, the transactions with how many, and the server\'s file, in that order, leaving out what the report has not', () => {
        stubFetch();
        const all = items({
            serverCsv: { label: 'Income lines as CSV', fileName: 'i.csv', fetch: async () => new Blob(['i']), count: 7 },
        });

        expect(all.result.current.items.map((i) => [i.id, i.label, i.hint])).toEqual([
            ['table', 'Table as CSV', 'as shown'],
            ['transactions', 'Transactions as CSV', 'all 1,042'],
            ['server-csv', 'Income lines as CSV', 'all 7'],
        ]);
        expect(items({ table: undefined, transactions: undefined }).result.current.items).toEqual([]);
    });

    it('builds the table in the browser and saves it under its name, the same bytes whoever asks', async () => {
        stubFetch();
        const { result } = items();

        await act(async () => { result.current.items[0]!.run(); });

        await waitFor(() => expect(saved).toHaveLength(1));
        expect(saved[0]!.name).toBe('Report A - table.csv');
        expect(await textOf(saved[0]!.blob)).toBe('\uFEFFCategory,Total\r\nCategory A,12.34\r\n');
    });

    it('asks the server for the transactions\' file under the report\'s own name and saves what it sends', async () => {
        const stub = stubFetch().on('GET', /\/reports\/lines\.csv$/, 'Posted date,Amount\r\n');
        const { result } = items();

        await act(async () => { result.current.items[1]!.run(); });

        await waitFor(() => expect(saved).toHaveLength(1));
        expect(stub.callsTo('GET', /\/reports\/lines\.csv$/)).toHaveLength(1);
        expect(saved[0]!.name).toBe('Report A - transactions.csv');
    });

    it('saves a file the server writes for a report of its own kind, through the caller\'s fetch', async () => {
        stubFetch().on('GET', /\/reports\/investment-income\/lines\.csv$/, 'Date,Amount\r\n');
        const { result } = items({
            transactions: undefined,
            serverCsv: {
                label: 'Transactions as CSV', fileName: 'Investment income - transactions.csv',
                fetch: () => fetchInvestmentIncomeLinesCsv(LEDGER, INCOME, null, 'Investment income - transactions.csv'),
            },
        });

        await act(async () => { result.current.items[1]!.run(); });

        await waitFor(() => expect(saved).toHaveLength(1));
        expect(saved[0]!.name).toBe('Investment income - transactions.csv');
    });

    it('reads the count once the menu is open, one line only, and not before or when the report knows it', async () => {
        const stub = stubFetch().on('GET', /\/reports\/lines$/, page([], { count: 1042 }));
        const closed = items({ open: false, transactions: { fileName: 't.csv', spec: SPEC } });
        await waitFor(() => expect(closed.result.current.items).toHaveLength(2));
        expect(stub.callsTo('GET', /\/reports\/lines$/)).toHaveLength(0);
        expect(closed.result.current.items[1]!.hint).toBeUndefined();

        const open = items({ open: true, transactions: { fileName: 't.csv', spec: SPEC } });
        await waitFor(() => expect(open.result.current.items[1]!.hint).toBe('all 1,042'));
        expect(stub.callsTo('GET', /\/reports\/lines$/)[0]!.search.get('limit')).toBe('1');

        const known = items({ open: true, transactions: { fileName: 't.csv', spec: SPEC, count: 5 } });
        expect(known.result.current.items[1]!.hint).toBe('all 5');
        expect(stub.callsTo('GET', /\/reports\/lines$/)).toHaveLength(1);
    });

    it('says the server\'s refusal of a file too large, and keeps it for the question it was of', async () => {
        stubFetch().on('GET', /\/reports\/lines\.csv$/, exportTooLarge());
        const { result } = items();

        await act(async () => { result.current.items[1]!.run(); });

        await waitFor(() => expect(result.current.failure).toBe(EXPORT_TOO_LARGE_DETAIL));
        expect(saved).toHaveLength(0);
        expect(result.current.busy).toBe(false);
    });
});
