import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, waitFor } from '@testing-library/react';

import { stubFetch, type StubbedCall } from '@/lib/annotations/fetchStub';

import { mountReportHook } from './reportHookTestKit';
import { ACCOUNTS, ACCOUNT_A, CARD_B, LEDGER, READER, line, page } from './reportLinesTestFixtures';
import { useTransactionsReport } from './useTransactionsReport';

// The Transactions report's view model, which the desktop view and the phone's will both draw: the
// lines read a page at a time under the spec, the totals and the transfer pairs as data, the sort,
// the report it came from, and a name that goes when the lines change. The server mocked at fetch.
// Every name and figure is invented.

afterEach(() => {
    vi.unstubAllGlobals();
});

const SEARCH = 'kind=transactions&dateMode=Sliding&windowCount=3&windowUnit=Month&windowAlign=true';

const OUT = line({ headerId: 'h-1', kind: 'Transfer', accountId: ACCOUNT_A, counterpartyAccountId: CARD_B, amount: -50 });
const INTO = line({ headerId: 'h-1', kind: 'Transfer', accountId: CARD_B, counterpartyAccountId: ACCOUNT_A, amount: 50 });
const TOTALS = { moneyIn: 50, moneyOut: -50, net: 0 };

function serve(lines: (call: StubbedCall) => unknown = () => page([OUT, INTO], { count: 2, ...TOTALS })) {
    return stubFetch()
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Household A', role: 'owner', currencyCode: 'USD' }])
        .on('GET', /^\/api\/auth\/me$/, READER)
        .on('GET', /\/accounts$/, ACCOUNTS)
        .on('GET', /\/tags$/, [])
        .on('GET', /\/reports\/lines$/, lines);
}

const mount = (search = SEARCH) => mountReportHook(() => useTransactionsReport(), { search });

describe('useTransactionsReport', () => {
    it('reads the lines under the Transactions spec, and holds them with the totals and the pairs', async () => {
        const stub = serve();
        const mounted = await mount();

        expect(mounted.current().running).toBe(true);
        await waitFor(() => expect(mounted.current().running).toBe(false));
        const [call] = stub.callsTo('GET', /\/reports\/lines$/);
        expect(call!.search.get('kind')).toBe('transactions');
        expect(call!.search.get('offset')).toBe('0');
        expect(mounted.current().lines).toHaveLength(2);
        expect(mounted.current().first?.count).toBe(2);
        expect(mounted.current().pairs).toEqual(['first', 'second']);
        expect(mounted.current().totals).toMatchObject({ withheld: false, moneyIn: 50, moneyOut: 50, net: 0 });
        expect(mounted.current().title).toBe('Transactions');
    });

    it('is the Transactions report whatever marker the link carries', async () => {
        serve();
        const mounted = await mount('dateMode=Sliding&windowCount=3&windowUnit=Month&windowAlign=true');

        expect(mounted.current().spec.kind).toBe('transactions');
    });

    it('pages with Load more, appending the next page to the lines shown', async () => {
        const stub = serve((call) => (call.search.get('offset') === '0'
            ? page([OUT], { count: 2, hasMore: true, offset: 0, limit: 1, ...TOTALS })
            : page([INTO], { count: 2, hasMore: false, offset: 1, limit: 1, ...TOTALS })));
        const mounted = await mount();
        await waitFor(() => expect(mounted.current().lines).toHaveLength(1));
        expect(mounted.current().linesQuery.hasNextPage).toBe(true);

        await act(async () => { await mounted.current().linesQuery.fetchNextPage(); });

        await waitFor(() => expect(mounted.current().lines).toHaveLength(2));
        expect(stub.callsTo('GET', /\/reports\/lines$/)).toHaveLength(2);
        expect(mounted.current().pairs).toEqual(['first', 'second']);
    });

    it('sorts newest first unless the link says otherwise, and ignores a sort the report does not have', async () => {
        serve();
        expect((await mount()).current()).toMatchObject({ sortBy: 'Date', sortDir: 'desc' });
        expect((await mount(`${SEARCH}&sortBy=Amount&sortDir=asc`)).current()).toMatchObject({ sortBy: 'Amount', sortDir: 'asc' });
        // The aggregation's Total is no sort of this report.
        expect((await mount(`${SEARCH}&sortBy=Total`)).current()).toMatchObject({ sortBy: 'Date', sortDir: 'desc' });
    });

    it('says the lines it listed for a figure only while it lists that figure\'s lines: a change of filter lets the name go', async () => {
        serve();
        const mounted = await mount(`${SEARCH}&name=Dining%20%C2%B7%202026-Q3`);
        await waitFor(() => expect(mounted.current().running).toBe(false));

        act(() => mounted.current().patch({ sortBy: 'Amount', sortDir: 'asc' }));
        await waitFor(() => expect(mounted.location().search.sortBy).toBe('Amount'));
        expect(mounted.location().search.name).toBe('Dining · 2026-Q3');

        act(() => mounted.current().patch({ accountIds: [ACCOUNT_A] }));
        await waitFor(() => expect(mounted.location().search.accountIds).toEqual([ACCOUNT_A]));
        expect(mounted.location().search.name).toBeUndefined();
        expect(mounted.location().search.kind).toBe('transactions');
    });

    it('names the report it came from, or the aggregation when that one was not named', async () => {
        serve();
        const named = await mount(`${SEARCH}&back=${encodeURIComponent(JSON.stringify({ name: 'Report B', measure: 'Spending' }))}`);
        expect(named.current().back).toMatchObject({ name: 'Report B' });
        expect(named.current().backName).toBe('Report B');

        const unnamed = await mount(`${SEARCH}&back=${encodeURIComponent(JSON.stringify({ measure: 'Spending' }))}`);
        expect(unnamed.current().backName).toBe('Income and Expenses');

        const none = await mount();
        expect(none.current().back).toBeUndefined();
        expect(none.current().backName).toBeNull();
    });

    it('says a filter on only what no longer exists, and an empty range', async () => {
        serve(() => page([], { count: 0 }));
        const mounted = await mount(`${SEARCH}&accountIds=acct-missing`);

        await waitFor(() => expect(mounted.current().first?.count).toBe(0));
        await waitFor(() => expect(mounted.current().gone).toBe(
            'Nothing matches: the account this report is filtered on no longer exists.',
        ));
    });

    it('hands the export the count once the lines are read, and none while a changed question runs', async () => {
        serve();
        const mounted = await mount();

        expect(mounted.current().exportTransactions.count).toBeUndefined();
        await waitFor(() => expect(mounted.current().exportTransactions.count).toBe(2));
        expect(mounted.current().exportTransactions.fileName).toMatch(/transactions\.csv$/);
        expect(mounted.current().exportTransactions.spec).toBe(mounted.current().spec);
        expect(mounted.current().exportQuestion).toContain('kind=transactions');
    });
});
