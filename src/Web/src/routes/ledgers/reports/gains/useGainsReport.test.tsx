import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, waitFor } from '@testing-library/react';

import type { GainsResult } from '@/types/report';

import { accountOf, mountKindHook } from '../kindHookHarness';
import { exportFileName } from '../reportExport';
import { gainsTableCsv, type GainsFigureTarget } from './gainsModel';
import {
    BROKERAGE,
    gainsByTreatment,
    gainsTaxableBySecurity,
    RETIREMENT,
} from './gainsTestFixtures';
import { gainsMissingRates, useGainsReport } from './useGainsReport';

// The Capital gains report's page model (ADR-0118 D8): the spec the URL holds, the
// figure whose sales are open, and the table as CSV. The server is mocked at fetch with
// the server's wire shapes; every name and figure is invented. The report reads and
// writes no money: the figures are the server's, passed through. Today is 2026-11-28.

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 28, 15, 0, 0));
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    cleanup();
});

const YTD = 'dateMode=Sliding&windowCount=1&windowUnit=Year&windowAlign=true';
const BY_TREATMENT = `kind=gains&grouping=TaxTreatment&bucket=None&${YTD}`;
const ACCOUNTS = [
    accountOf({ id: BROKERAGE, name: 'Brokerage', accountType: 'investment' }),
    accountOf({ id: RETIREMENT, name: 'Retirement Account', accountType: 'investment' }),
];

function open(search = BY_TREATMENT, answer: GainsResult = gainsByTreatment()) {
    return mountKindHook(useGainsReport, search, {
        accounts: ACCOUNTS,
        routes: (stub) => {
            stub.on('GET', /\/securities$/, []);
            stub.on('GET', /\/reports\/gains$/, answer);
        },
    });
}
const settled = async (m: ReturnType<typeof open>) => {
    await waitFor(() => expect(m.current().result).toBeDefined());
    await waitFor(() => expect(m.current().running).toBe(false));
};
const TARGET: GainsFigureTarget = {
    drill: { groupKey: 'Taxable' } as unknown as GainsFigureTarget['drill'],
    column: 'gain',
    name: 'Taxable',
    rowKey: 'group:Taxable',
};

describe('useGainsReport: what it asks', () => {
    it('reads the spec from the URL: the grouping and the range', async () => {
        const m = open();
        await settled(m);
        const asked = m.stub.callsTo('GET', /\/reports\/gains$/).at(-1)!.search;
        expect(asked.get('grouping')).toBe('TaxTreatment');
        expect(asked.get('today')).toBe('2026-11-28');
        expect(m.current().grouping).toBe('TaxTreatment');
        expect(m.current().title).toBe('Capital gains');
        expect(m.current().rangeWords).toBe('year to date');
    });

    it('groups by security when the URL has no grouping', async () => {
        const m = open(`kind=gains&${YTD}`, gainsTaxableBySecurity());
        await settled(m);
        expect(m.current().grouping).toBe('Security');
    });

    it('takes a saved report\'s name as the title', async () => {
        const m = open(`${BY_TREATMENT}&name=Report A`);
        await settled(m);
        expect(m.current().title).toBe('Report A');
    });
});

describe('useGainsReport: a control', () => {
    it('writes the patch into the URL under its kind and replaces the history entry', async () => {
        const m = open();
        await settled(m);
        const entries = m.router.history.length;
        act(() => m.current().patch({ grouping: 'Security' }));
        await waitFor(() => expect(m.router.state.location.search).toMatchObject({ kind: 'gains', grouping: 'Security' }));
        expect(m.router.history.length).toBe(entries);
    });

    it('asks again under the new request', async () => {
        const m = open();
        await settled(m);
        const first = m.current().requestKey;
        act(() => m.current().patch({ grouping: 'Security' }));
        await waitFor(() => expect(m.stub.callsTo('GET', /\/reports\/gains$/).at(-1)!.search.get('grouping')).toBe('Security'));
        expect(m.current().requestKey).not.toBe(first);
    });
});

describe('useGainsReport: the sales drill', () => {
    it('opens a figure and closes it', async () => {
        const m = open();
        await settled(m);
        act(() => m.current().openDrill(TARGET));
        expect(m.current().drilled).toEqual(TARGET);
        act(() => m.current().closeDrill());
        expect(m.current().drilled).toBeNull();
    });

    it('closes when any control changes the report', async () => {
        const m = open();
        await settled(m);
        act(() => m.current().openDrill(TARGET));
        act(() => m.current().patch({ grouping: 'Security' }));
        await waitFor(() => expect(m.current().drilled).toBeNull());
    });
});

describe('useGainsReport: what the body says', () => {
    it('is empty with the desktop\'s sentence when no sale was found', async () => {
        const m = open(BY_TREATMENT, gainsByTreatment({ groupTotals: [] }));
        await settled(m);
        expect(m.current().empty).toBe(true);
        expect(m.current().emptyText).toBe('No sales in this range. Widen the range, or change the filters.');
    });

    it('is not empty with sales found', async () => {
        const m = open();
        await settled(m);
        expect(m.current().empty).toBe(false);
    });

    it('says a filter on accounts the ledger no longer has before it says no sale was found', async () => {
        const m = open(`${BY_TREATMENT}&accountIds=acct-gone`, gainsByTreatment({ groupTotals: [] }));
        await settled(m);
        await waitFor(() => expect(m.current().emptyText)
            .toBe('Nothing matches: the account this report is filtered on no longer exists.'));
    });

    it('names each missing rate once, whichever level it came from', () => {
        const rate = { fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-10-31', reason: 'rate_unavailable' as const };
        const base = gainsByTreatment();
        const result: GainsResult = {
            ...base,
            rateUnavailable: [rate],
            groupTotals: [{ ...base.groupTotals[0]!, rateUnavailable: [rate, { ...rate, date: '2026-10-30' }] }],
            periodTotals: [{ period: '2026-Q3', figures: base.total, rateUnavailable: [{ ...rate, toCurrency: 'GBP' }] }],
        };
        expect(gainsMissingRates(result)).toEqual([rate, { ...rate, date: '2026-10-30' }, { ...rate, toCurrency: 'GBP' }]);
        expect(gainsMissingRates(base)).toEqual([]);
    });
});

describe('useGainsReport: the table as CSV', () => {
    it('is built from the answer already read, with the range in its name, and asks for nothing more', async () => {
        const m = open();
        await settled(m);
        const asks = m.stub.callsTo('GET', /\/reports\/gains$/).length;
        expect(m.current().csv.fileName).toBe(exportFileName('Capital gains', 'Year to date'));
        expect(await m.current().csv.build()).toBe(gainsTableCsv(gainsByTreatment(), 'TaxTreatment'));
        expect(m.stub.callsTo('GET', /\/reports\/gains$/)).toHaveLength(asks);
    });
});
