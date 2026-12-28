import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, waitFor } from '@testing-library/react';

import type { PortfolioResult } from '@/types/report';

import { accountOf, mountKindHook } from '../kindHookHarness';
import { exportFileName } from '../reportExport';
import { portfolioTableCsv } from './portfolioModel';
import { BROKERAGE, RETIREMENT, US_TOTAL, cash, portfolioByAccount, portfolioBySecurity } from './portfolioTestFixtures';
import { portfolioMissingRates, usePortfolioReport } from './usePortfolioReport';

// The Portfolio report's page model (ADR-0118 D7): the spec the URL holds, the one patch
// that writes a control, the holding whose lots are open, and the table as CSV. The server
// is mocked at fetch with the server's wire shapes; every name and figure is invented.
// The report reads and writes no money: the figures are the server's, passed through.
// Today is 2026-11-28.

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 28, 15, 0, 0));
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    cleanup();
});

const ACCOUNTS = [
    accountOf({ id: BROKERAGE, name: 'Brokerage', accountType: 'investment' }),
    accountOf({ id: RETIREMENT, name: 'Retirement Account', accountType: 'investment' }),
];
const BY_SECURITY = `kind=portfolio&asOf=EndOfLastMonth&grouping=Security&accountIds=${BROKERAGE}&accountIds=${RETIREMENT}`;

function open(search = BY_SECURITY, answer: PortfolioResult = portfolioBySecurity()) {
    return mountKindHook(usePortfolioReport, search, {
        accounts: ACCOUNTS,
        routes: (stub) => {
            stub.on('GET', /\/securities$/, []);
            stub.on('GET', /\/reports\/portfolio$/, answer);
        },
    });
}
const settled = async (m: ReturnType<typeof open>) => {
    await waitFor(() => expect(m.current().result).toBeDefined());
    await waitFor(() => expect(m.current().running).toBe(false));
};

describe('usePortfolioReport: what it asks', () => {
    it('reads the spec from the URL and asks for the as-of, the grouping and the accounts by name', async () => {
        const m = open();
        await settled(m);
        const asked = m.stub.callsTo('GET', /\/reports\/portfolio$/).at(-1)!.search;
        expect(asked.get('asOf')).toBe('EndOfLastMonth');
        expect(asked.get('grouping')).toBe('Security');
        expect(asked.getAll('accountIds')).toEqual([BROKERAGE, RETIREMENT]);
        expect(asked.get('today')).toBe('2026-11-28');
        expect(m.current().spec.asOf).toBe('EndOfLastMonth');
        expect(m.current().title).toBe('Portfolio');
    });

    it('takes a saved report\'s name as the title', async () => {
        const m = open(`${BY_SECURITY}&name=Report A`);
        await settled(m);
        expect(m.current().title).toBe('Report A');
    });

    it("says the day the figures value: the spec's as of today before it answers, the server's after", async () => {
        let release: () => void = () => {};
        const held = new Promise<void>((resolve) => { release = resolve; });
        const m = mountKindHook(usePortfolioReport, 'kind=portfolio&grouping=Security', {
            accounts: ACCOUNTS,
            routes: (stub) => {
                stub.on('GET', /\/securities$/, []);
                stub.on('GET', /\/reports\/portfolio$/, () => held.then(() => portfolioBySecurity()));
            },
        });
        await waitFor(() => expect(m.current().running).toBe(true));
        expect(m.current().result).toBeUndefined();
        expect(m.current().asOfDay).toBe('2026-11-28');
        release();
        await settled(m);
        expect(m.current().asOfDay).toBe('2026-10-31');
    });
});

describe('usePortfolioReport: a control', () => {
    it('writes the patch into the URL under its kind and replaces the history entry', async () => {
        const m = open();
        await settled(m);
        const entries = m.router.history.length;
        act(() => m.current().patch({ grouping: 'Account' }));
        await waitFor(() => expect(m.router.state.location.search).toMatchObject({ kind: 'portfolio', grouping: 'Account', asOf: 'EndOfLastMonth' }));
        expect(m.router.history.length).toBe(entries);
    });

    it('asks again under the new request', async () => {
        const m = open();
        await settled(m);
        const first = m.current().requestKey;
        act(() => m.current().patch({ asOf: 'EndOfLastYear' }));
        await waitFor(() => expect(m.stub.callsTo('GET', /\/reports\/portfolio$/).at(-1)!.search.get('asOf')).toBe('EndOfLastYear'));
        expect(m.current().requestKey).not.toBe(first);
    });
});

describe('usePortfolioReport: the lots drill', () => {
    it('opens a security\'s lots, keyed by its group and row, and ignores a row with no security', async () => {
        const m = open();
        await settled(m);
        const group = m.current().result!.groups[0]!;
        act(() => m.current().openDrill(group, group.rows.at(-1)!));
        expect(m.current().drilled).toBeNull();
        act(() => m.current().openDrill(group, group.rows[0]!));
        expect(m.current().drilled).toEqual({
            key: `:${US_TOTAL}`,
            drill: { securityId: US_TOTAL, accountId: null },
            name: 'US Total Market Index',
        });
    });

    it('names the brokerage a holding is in under Account grouping', async () => {
        const m = open(`kind=portfolio&grouping=Account`, portfolioByAccount());
        await settled(m);
        const retirement = m.current().result!.groups[1]!;
        act(() => m.current().openDrill(retirement, retirement.rows[0]!));
        expect(m.current().drilled).toMatchObject({
            key: `${RETIREMENT}:${US_TOTAL}`,
            drill: { securityId: US_TOTAL, accountId: RETIREMENT },
        });
    });

    it('closes when the report changes, and when it is closed', async () => {
        const m = open();
        await settled(m);
        const group = m.current().result!.groups[0]!;
        act(() => m.current().openDrill(group, group.rows[0]!));
        expect(m.current().drilled).not.toBeNull();
        act(() => m.current().closeDrill());
        expect(m.current().drilled).toBeNull();
        act(() => m.current().openDrill(group, group.rows[0]!));
        act(() => m.current().patch({ asOf: 'EndOfLastYear' }));
        await waitFor(() => expect(m.current().drilled).toBeNull());
    });
});

describe('usePortfolioReport: what the body says', () => {
    it('is empty with the desktop\'s sentence when nothing was held, and not before it answers', async () => {
        const m = open(BY_SECURITY, portfolioBySecurity({ groups: [{ ...portfolioBySecurity().groups[0]!, rows: [] }] }));
        await settled(m);
        expect(m.current().empty).toBe(true);
        expect(m.current().emptyText).toBe('Nothing was held on 2026-10-31.');
    });

    it('is not empty with only a cash row held', async () => {
        const base = portfolioBySecurity();
        const m = open(BY_SECURITY, { ...base, groups: [{ ...base.groups[0]!, rows: [cash(BROKERAGE, 'Brokerage', 2_104.6, 100)] }] });
        await settled(m);
        expect(m.current().empty).toBe(false);
    });

    it('says a filter on accounts the ledger no longer has before it says nothing was held', async () => {
        const base = portfolioBySecurity();
        const m = open(`kind=portfolio&accountIds=acct-gone`, { ...base, groups: [{ ...base.groups[0]!, rows: [] }] });
        await settled(m);
        await waitFor(() => expect(m.current().emptyText)
            .toBe('Nothing matches: the account this report is filtered on no longer exists.'));
    });

    it('names each missing rate once, whichever level it came from', () => {
        const rate = { fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-10-31', reason: 'rate_unavailable' as const };
        const base = portfolioBySecurity();
        const group = base.groups[0]!;
        const result: PortfolioResult = {
            ...base,
            rateUnavailable: [rate],
            groups: [{ ...group, rateUnavailable: [rate], rows: [{ ...group.rows[0]!, rateUnavailable: [rate, { ...rate, date: '2026-10-30' }] }] }],
        };
        expect(portfolioMissingRates(result)).toEqual([rate, { ...rate, date: '2026-10-30' }]);
        expect(portfolioMissingRates(base)).toEqual([]);
    });
});

describe('usePortfolioReport: the table as CSV', () => {
    it('is built from the answer already read, with the as-of day in its name, and asks for nothing more', async () => {
        const m = open();
        await settled(m);
        const asks = m.stub.callsTo('GET', /\/reports\/portfolio$/).length;
        expect(m.current().csv.fileName).toBe(exportFileName('Portfolio', '2026-10-31'));
        expect(await m.current().csv.build()).toBe(portfolioTableCsv(portfolioBySecurity()));
        expect(m.stub.callsTo('GET', /\/reports\/portfolio$/)).toHaveLength(asks);
    });
});
