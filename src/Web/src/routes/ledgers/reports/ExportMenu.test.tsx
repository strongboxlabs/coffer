import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { fetchInvestmentIncomeLinesCsv } from '@/lib/api';
import { problem, stubFetch } from '@/lib/annotations/fetchStub';
import type { ReportSpec } from '@/types/report';

import { ExportMenu } from './ExportMenu';

/**
 * The Export menu of the reports of their own kind (ADR-0118, call 17): the table as
 * CSV, built in the browser; a file the server writes (Investment income's
 * "Transactions as CSV"), fetched and saved under its name; and Print. The server
 * mocked at `fetch`. Every name is invented.
 */

const LEDGER = 'ledger-1';
const INCOME: ReportSpec = {
    kind: 'investment-income', measure: 'Spending', groupBy: 'Category', bucket: 'Quarter', dateMode: 'Sliding',
    windowCount: 1, windowUnit: 'Year', windowAlign: true, grouping: 'Category', view: 'table',
};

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

const textOf = (blob: Blob) => new Promise<string>((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.readAsText(blob);
});

function renderMenu(props: Partial<Parameters<typeof ExportMenu>[0]> = {}) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
        <QueryClientProvider client={qc}>
            <ExportMenu
                ledgerId={LEDGER}
                question="q-1"
                table={{ fileName: 'Investment income - table.csv', build: () => 'Category,Total\r\nDividends,1216.65\r\n' }}
                serverCsv={{
                    label: 'Transactions as CSV',
                    fileName: 'Investment income - transactions.csv',
                    fetch: () => fetchInvestmentIncomeLinesCsv(LEDGER, INCOME, null, 'Investment income - transactions.csv'),
                    count: 1042,
                }}
                {...props}
            />
        </QueryClientProvider>,
    );
}

describe('ExportMenu with a file the server writes', () => {
    it('offers the table, the server\'s file with how many lines it holds, and Print, in that order', async () => {
        stubFetch();
        const user = userEvent.setup();
        renderMenu();

        await user.click(screen.getByRole('button', { name: /Export/ }));

        expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual([
            'Table as CSVas shown', 'Transactions as CSVall 1,042', 'Print',
        ]);
    });

    it('says no count when it is not known, and reads none of the aggregation\'s lines for one', async () => {
        const stub = stubFetch();
        const user = userEvent.setup();
        renderMenu({
            serverCsv: { label: 'Transactions as CSV', fileName: 'x.csv', fetch: () => Promise.resolve(new Blob(['x'])) },
        });

        await user.click(screen.getByRole('button', { name: /Export/ }));

        expect(screen.getByRole('menuitem', { name: /Transactions as CSV/ })).toHaveTextContent(/^Transactions as CSV$/);
        expect(stub.calls).toHaveLength(0);
    });

    it('fetches the server\'s file with the report\'s question and saves it under its name', async () => {
        const stub = stubFetch().on('GET', /\/reports\/investment-income\/lines\.csv$/, 'Date,Account\r\n2026-09-30,Brokerage\r\n');
        const user = userEvent.setup();
        renderMenu();

        await user.click(screen.getByRole('button', { name: /Export/ }));
        await user.click(screen.getByRole('menuitem', { name: /Transactions as CSV/ }));

        await waitFor(() => expect(saved).toHaveLength(1));
        expect(saved[0]!.name).toBe('Investment income - transactions.csv');
        // The server's file, as it came: a Blob of the fetch's own.
        expect(await saved[0]!.blob.text()).toContain('2026-09-30,Brokerage');
        const asked = stub.callsTo('GET', /\/reports\/investment-income\/lines\.csv$/)[0]!.search;
        expect(asked.get('grouping')).toBe('Category');
        expect(asked.get('filename')).toBe('Investment income - transactions.csv');
        expect(asked.has('drillGroupId')).toBe(false);
    });

    it('says a refusal of the server\'s file under the button', async () => {
        stubFetch().on('GET', /\/reports\/investment-income\/lines\.csv$/,
            problem(422, 'The file would be too large. Narrow the range.', 'report-export-too-large'));
        const user = userEvent.setup();
        renderMenu();

        await user.click(screen.getByRole('button', { name: /Export/ }));
        await user.click(screen.getByRole('menuitem', { name: /Transactions as CSV/ }));

        expect(await screen.findByRole('alert')).toHaveTextContent('The file would be too large. Narrow the range.');
        expect(saved).toHaveLength(0);
    });

    it('still builds the table in the browser beside it', async () => {
        stubFetch();
        const user = userEvent.setup();
        renderMenu();

        await user.click(screen.getByRole('button', { name: /Export/ }));
        await user.click(screen.getByRole('menuitem', { name: /Table as CSV/ }));

        await waitFor(() => expect(saved).toHaveLength(1));
        expect(saved[0]!.name).toBe('Investment income - table.csv');
        expect(await textOf(saved[0]!.blob)).toContain('Dividends,1216.65');
    });
});
