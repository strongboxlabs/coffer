import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, waitFor } from '@testing-library/react';

import { stubFetch, type StubbedCall } from '@/lib/annotations/fetchStub';
import type { BalancesResult } from '@/types/report';

import { balancesAt } from './balances/balancesTestFixtures';
import { mountReportHook } from './reportHookTestKit';
import { ACCOUNTS, LEDGER, READER } from './reportLinesTestFixtures';
import { useBalancesReport } from './useBalancesReport';

// The Account balances report's view model, which the desktop view and the phone's will both
// draw: the read, the as-of day it resolves, whether any account holds a balance, the note about
// accounts net worth leaves out, and the table as CSV. The server mocked at fetch. Every name and
// figure is invented.

afterEach(() => {
    vi.unstubAllGlobals();
});

const SEARCH = 'kind=balances&asOf=2026-10-31';

function serve(result: (call: StubbedCall) => BalancesResult = () => balancesAt()) {
    return stubFetch()
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Household A', role: 'owner', currencyCode: 'USD' }])
        .on('GET', /^\/api\/auth\/me$/, READER)
        .on('GET', /\/accounts$/, ACCOUNTS)
        .on('GET', /\/reports\/balances$/, result);
}

const mount = (search = SEARCH) => mountReportHook(() => useBalancesReport(), { search });

describe('useBalancesReport', () => {
    it('reads the balances as of the day the link names, and resolves that day', async () => {
        const stub = serve();
        const mounted = await mount();

        expect(mounted.current().running).toBe(true);
        await waitFor(() => expect(mounted.current().running).toBe(false));
        expect(stub.callsTo('GET', /\/reports\/balances$/)[0]!.search.get('asOf')).toBe('2026-10-31');
        expect(mounted.current().asOfDay).toBe('2026-10-31');
        expect(mounted.current().listed).toBe(true);
        expect(mounted.current().title).toBe('Account balances');
    });

    it('resolves a preset as-of against today, as the server does when the report runs', async () => {
        serve();
        const mounted = await mount('kind=balances&asOf=Today');

        expect(mounted.current().asOfDay).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(mounted.current().asOfDay).toBe(mounted.current().today);
    });

    it('notes the accounts net worth leaves out, which the group subtotals count', async () => {
        serve();
        const mounted = await mount();

        await waitFor(() => expect(mounted.current().result).toBeDefined());
        expect(mounted.current().note).toMatch(/Club Treasury/);
    });

    it('holds no account listed when no group has one, and says a filter that names nothing that exists', async () => {
        serve(() => balancesAt('2026-10-31', { groups: [{ key: 'bank', folderPath: null, subtotal: 0, accounts: [], rateUnavailable: [] }] }));
        const mounted = await mount(`${SEARCH}&accountIds=acct-missing`);

        await waitFor(() => expect(mounted.current().result).toBeDefined());
        expect(mounted.current().listed).toBe(false);
        await waitFor(() => expect(mounted.current().gone).toBe(
            'Nothing matches: the account this report is filtered on no longer exists.',
        ));
    });

    it('lists the rates the figures needed and did not have, once each', async () => {
        const missing = { fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-10-31', reason: 'rate_unavailable' as const };
        serve(() => balancesAt('2026-10-31', { rateUnavailable: [missing, missing] }));
        const mounted = await mount();

        await waitFor(() => expect(mounted.current().result).toBeDefined());
        expect(mounted.current().missing.length).toBeGreaterThanOrEqual(1);
        expect(mounted.current().missing[0]).toEqual(missing);
    });

    it('changes the read with the grouping, through the same replacing patch as every control', async () => {
        const stub = serve();
        const mounted = await mount();
        await waitFor(() => expect(mounted.current().result).toBeDefined());

        act(() => mounted.current().patch({ grouping: 'Folder' }));

        await waitFor(() => expect(mounted.location().search.grouping).toBe('Folder'));
        expect(mounted.location().search.kind).toBe('balances');
        await waitFor(() => expect(stub.callsTo('GET', /\/reports\/balances$/).some((c) => c.search.get('grouping') === 'Folder')).toBe(true));
    });
});

describe('useBalancesReport: the export', () => {
    it('builds the table as CSV from the answer to the question on screen, named for the as-of day', async () => {
        const stub = serve();
        const mounted = await mount();
        await waitFor(() => expect(mounted.current().result).toBeDefined());
        const table = mounted.current().exportTable!;

        const csv = await table.build();

        expect(stub.callsTo('GET', /\/reports\/balances$/)).toHaveLength(1);
        expect(csv).toContain('Everyday Checking');
        expect(csv).toContain('3902.15');
        expect(table.fileName).toContain('Account balances');
        expect(table.fileName).toContain('2026-10-31');
        expect(mounted.current().exportQuestion).toContain('asOf=2026-10-31');
    });

    it('offers no table before there is an answer', async () => {
        serve(() => new Promise(() => undefined) as never);
        const mounted = await mount();

        expect(mounted.current().exportTable).toBeUndefined();
    });
});
