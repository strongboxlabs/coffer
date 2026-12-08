import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { StubbedCall } from '@/lib/annotations/fetchStub';
import { formatCurrency } from '@/lib/money';
import type { AllocationResult } from '@/lib/types/portfolio';
import type { AllocationHoldingsResult } from '@/types/report';

import { widgetDomId } from '../../home/homeContext';
import { homeStub, layoutWithTiles, renderHome } from '../../home/homeTestFixtures';
import { account, renderReportView } from '../netWorth/viewTestHarness';
import { allocationHoldingsCsv, allocationTableCsv } from './allocationModel';
import { bucketLabel, cashNote } from './allocationLabels';
import {
    allocationByClass,
    allocationBySecurity,
    bucket,
    equityHoldings,
    holding,
    US_TOTAL,
} from './allocationTestFixtures';

// The Asset allocation report (ADR-0118 D7) through the real view, the server mocked
// at fetch with the server's wire shapes. Every name and figure is invented. Today is
// 2026-11-28.

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 28, 15, 0, 0));
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    cleanup();
});

const usd = (n: number) => formatCurrency(n, 'USD');
const BY_CLASS = 'kind=allocation&asOf=EndOfLastMonth&grouping=AssetClass&view=chart';
const ACCOUNTS = [
    account({ id: 'acct-brokerage', name: 'Brokerage', accountType: 'investment' }),
    account({ id: 'acct-retirement', name: 'Retirement Account', accountType: 'investment' }),
];

function open(
    search = BY_CLASS,
    answer: AllocationResult | ((call: StubbedCall) => AllocationResult) = allocationByClass(),
    holdings: AllocationHoldingsResult = equityHoldings(),
) {
    const { stub } = renderReportView(search, ACCOUNTS);
    stub.on('GET', /\/reports\/allocation$/, answer);
    stub.on('GET', /\/reports\/allocation\/holdings$/, holdings);
    return stub;
}

const table = () => screen.findByRole('table', { name: 'Asset allocation' });
const rowTexts = (t: HTMLElement) => within(t).getAllByRole('row').slice(1).map((r) => r.textContent);

describe('Asset allocation', () => {
    it('asks for the as-of and the grouping by name, and says what it is', async () => {
        const stub = open();
        await table();
        const asked = stub.callsTo('GET', /\/reports\/allocation$/).at(-1)!.search;
        expect(asked.get('asOf')).toBe('EndOfLastMonth');
        expect(asked.get('grouping')).toBe('AssetClass');
        expect(asked.get('today')).toBe('2026-11-28');
        expect(asked.has('dimension')).toBe(false);
        expect(screen.getByText('Asset allocation · by asset class · as of end of last month (2026-10-31)')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'As of: End of last month' })).toBeInTheDocument();
        expect(screen.getByLabelText('Group by')).toHaveValue('AssetClass');
        expect(screen.getByRole('button', { name: 'Chart' })).toHaveAttribute('aria-pressed', 'true');
    });

    it('draws each class as a bar ranked by value, scaled to the largest, with its value and percent', async () => {
        open();
        const bars = await screen.findByRole('list', { name: 'Asset allocation by asset class' });
        const items = within(bars).getAllByRole('button');
        expect(items.map((b) => b.getAttribute('aria-label'))).toEqual([
            `Equity · ${usd(106_321.8)} · 71.5%`,
            `Fixed income · ${usd(38_986.5)} · 26.2%`,
            `Cash · ${usd(3_412.5)} · 2.3%`,
        ]);
        const widths = items.map((b) => (b.querySelector('[data-bar-fill]') as HTMLElement).style.width);
        expect(widths[0]).toBe('100%');
        expect(parseFloat(widths[1]!)).toBeCloseTo((26.2 / 71.5) * 100, 2);
        expect(parseFloat(widths[2]!)).toBeCloseTo((2.3 / 71.5) * 100, 2);
    });

    it('puts the table under the chart: each class, its value and percent, and the total', async () => {
        open();
        const t = await table();
        expect(within(t).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Asset class', 'Value', '%']);
        expect(rowTexts(t)).toEqual([
            `Equity${usd(106_321.8)}71.5%`,
            `Fixed income${usd(38_986.5)}26.2%`,
            `Cash${usd(3_412.5)}2.3%`,
            `Total${usd(148_720.8)}100.0%`,
        ]);
        expect(screen.getByText(`Brokerage cash of ${usd(2_104.6)} is not a security, so it is in no class.`)).toBeInTheDocument();
    });

    it('shows the table alone in the table view', async () => {
        open('kind=allocation&asOf=EndOfLastMonth');
        await table();
        expect(screen.queryByRole('list', { name: /^Asset allocation by/ })).toBeNull();
        expect(screen.getByRole('button', { name: 'Table' })).toHaveAttribute('aria-pressed', 'true');
    });

    it('says where cash is under each grouping', () => {
        expect(cashNote('Region', '$5.00')).toBe('Brokerage cash of $5.00 is not a security, so it is in no region.');
        expect(cashNote('Vehicle', '$5.00')).toBe('Brokerage cash of $5.00 is not a security, so it is in no vehicle.');
        expect(cashNote('Security', '$5.00')).toBe('Brokerage cash of $5.00 is not a security, so it is not in these figures.');
        expect(cashNote('Account', '$5.00')).toBe('Brokerage cash of $5.00 is not a security, so it is not in these figures.');
    });

    it('names a class as people say it and a security or account as it is named', () => {
        expect(bucketLabel('AssetClass', 'fixed_income')).toBe('Fixed income');
        expect(bucketLabel('Region', 'Unclassified')).toBe('Unclassified');
        expect(bucketLabel('Security', 'iShares Core')).toBe('iShares Core');
        expect(bucketLabel('Account', 'my_brokerage')).toBe('my_brokerage');
    });

    it('groups by security: the first column says so and the note says cash is not in the figures', async () => {
        open('kind=allocation&grouping=Security', allocationBySecurity());
        const t = await table();
        expect(within(t).getAllByRole('columnheader')[0]).toHaveTextContent('Security');
        expect(rowTexts(t)[0]).toBe(`US Total Market Index${usd(87_438)}58.8%`);
        expect(screen.getByText(`Brokerage cash of ${usd(2_104.6)} is not a security, so it is not in these figures.`)).toBeInTheDocument();
    });

    it('names a fund look-through cannot split', async () => {
        open(BY_CLASS, allocationByClass({
            undecomposedMultiAssets: [{ securityId: 'sec-balanced', ticker: null, name: 'Balanced Fund', marketValue: 500, percentOfTotal: 0.3 }],
        }));
        await table();
        expect(screen.getByText('Balanced Fund (0.3%) isn\'t split into asset classes, so the other rows read low.')).toBeInTheDocument();
    });

    it('keeps the server\'s order by converted value across currencies, and no bar runs past its track', async () => {
        // By account each brokerage's value is in its own currency (ADR-0118 D3); the server
        // ranks the rows by what they are worth together. A yen brokerage's own figure is the
        // larger number, its share the smaller.
        open('kind=allocation&grouping=Account&view=chart', allocationByClass({
            buckets: [
                bucket('Brokerage', 500_000, 88.2, { bucketId: 'acct-brokerage' }),
                bucket('Yen Brokerage', 10_000_000, 11.8, { bucketId: 'acct-yen', currencyCode: 'JPY' }),
            ],
            totalMarketValue: 567_000,
        }));
        const t = await table();
        expect(rowTexts(t).slice(0, 2)).toEqual([
            `Brokerage${usd(500_000)}88.2%`,
            `Yen Brokerage${formatCurrency(10_000_000, 'JPY')}11.8%`,
        ]);
        const bars = screen.getByRole('list', { name: 'Asset allocation by account' });
        const widths = within(bars).getAllByRole('button')
            .map((b) => parseFloat((b.querySelector('[data-bar-fill]') as HTMLElement).style.width));
        expect(widths[0]).toBe(100);
        expect(widths[1]).toBeCloseTo((11.8 / 88.2) * 100, 2);
    });

    it('says "no rate" for a figure that needs a missing rate, and draws no bar for it', async () => {
        const missing = { fromCurrency: 'CAD', toCurrency: 'USD', date: '2026-10-31', reason: 'rate_unavailable' as const };
        open(BY_CLASS, allocationByClass({
            buckets: [bucket('equity', null, null, { rateUnavailable: [missing] })],
            totalMarketValue: null, rateUnavailable: [missing],
        }));
        const t = await table();
        const total = within(t).getByRole('row', { name: /^Total/ });
        expect(within(total).getByText('no rate')).toHaveAttribute('title', 'No CAD to USD rate for Oct 31, 2026.');
        const bars = screen.getByRole('list', { name: 'Asset allocation by asset class' });
        expect(bars.querySelector('[data-bar-fill]')).toBeNull();
    });
});

describe('Asset allocation, a class\'s holdings', () => {
    it('opens the holdings from a bar: each security\'s value and share of the class, adding to the bar', async () => {
        const stub = open();
        const user = userEvent.setup();
        const bars = await screen.findByRole('list', { name: 'Asset allocation by asset class' });
        const equity = within(bars).getByRole('button', { name: /^Equity/ });
        await user.hover(equity);
        expect(await screen.findByRole('tooltip')).toHaveTextContent('Click for holdings');
        await user.click(equity);

        const panel = await screen.findByRole('complementary', { name: 'Equity · holdings on 2026-10-31' });
        const asked = stub.callsTo('GET', /\/reports\/allocation\/holdings$/).at(-1)!.search;
        expect(asked.get('bucket')).toBe('equity');
        expect(asked.has('bucketId')).toBe(false);
        expect(asked.get('asOf')).toBe('EndOfLastMonth');
        expect(asked.get('grouping')).toBe('AssetClass');
        expect(asked.get('today')).toBe('2026-11-28');

        expect(within(panel).getByText(`71.5% of the total · value ${usd(106_321.8)}`)).toBeInTheDocument();
        const holdings = await within(panel).findByRole('table', { name: 'Holdings' });
        expect(within(holdings).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Security', 'Value', '% of class']);
        expect(rowTexts(holdings)).toEqual([
            `US Total Market Index${usd(87_438)}82.2%`,
            `Large-Cap Stock B${usd(9_568.8)}9.0%`,
            `International Index${usd(9_315)}8.8%`,
            `Total${usd(106_321.8)}100.0%`,
        ]);
        expect(within(panel).getByRole('status')).toHaveTextContent('Showing all 3');
        expect(within(panel).getByRole('button', { name: 'Export CSV' })).toBeInTheDocument();
        expect(equity).toHaveAttribute('aria-current', 'true');
    });

    it('opens the same holdings from the table\'s value', async () => {
        open('kind=allocation&asOf=EndOfLastMonth');
        const t = await table();
        await userEvent.setup().click(within(t).getByRole('button', { name: usd(106_321.8) }));
        expect(await screen.findByRole('complementary', { name: 'Equity · holdings on 2026-10-31' })).toBeInTheDocument();
        expect(within(t).queryByRole('button', { name: usd(148_720.8) })).toBeNull();
    });

    it('under Security grouping asks by the security\'s id', async () => {
        const stub = open('kind=allocation&grouping=Security', allocationBySecurity(), equityHoldings({
            bucket: 'US Total Market Index', bucketId: US_TOTAL,
            holdings: [holding(US_TOTAL, 'US Total Market Index', 87_438, 100)], total: 87_438,
        }));
        const t = await table();
        await userEvent.setup().click(within(t).getByRole('button', { name: usd(87_438) }));
        await screen.findByRole('complementary', { name: /^US Total Market Index · holdings on/ });
        const asked = stub.callsTo('GET', /\/reports\/allocation\/holdings$/).at(-1)!.search;
        expect(asked.get('bucketId')).toBe(US_TOTAL);
        expect(asked.has('bucket')).toBe(false);
        expect(screen.getByRole('table', { name: 'Holdings' })).toBeInTheDocument();
        expect(within(screen.getByRole('table', { name: 'Holdings' })).getAllByRole('columnheader').map((h) => h.textContent))
            .toEqual(['Security', 'Value', '%']);
    });

    it('shows the part of a fund that look-through puts in the class', async () => {
        open(BY_CLASS, allocationByClass(), equityHoldings({
            holdings: [
                holding(US_TOTAL, 'US Total Market Index', 87_438, 82.2),
                holding('sec-balanced', 'Balanced Fund', 300, 0.3, { share: 0.6 }),
            ],
        }));
        const bars = await screen.findByRole('list', { name: 'Asset allocation by asset class' });
        await userEvent.setup().click(within(bars).getByRole('button', { name: /^Equity/ }));
        const panel = await screen.findByRole('complementary', { name: /^Equity/ });
        const holdings = await within(panel).findByRole('table', { name: 'Holdings' });
        expect(within(holdings).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Security', 'Of position', 'Value', '% of class']);
        expect(rowTexts(holdings)[1]).toBe(`Balanced Fund60.0%${usd(300)}0.3%`);
        expect(within(panel).getByText('Of position: the part of a fund\'s value its components put in this class.')).toBeInTheDocument();
    });

    it('closes with Esc', async () => {
        open();
        const user = userEvent.setup();
        const bars = await screen.findByRole('list', { name: 'Asset allocation by asset class' });
        const equity = within(bars).getByRole('button', { name: /^Equity/ });
        await user.click(equity);
        await screen.findByRole('complementary', { name: /^Equity/ });
        await user.keyboard('{Escape}');
        await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull());
        expect(equity).toHaveFocus();
    });
});

describe('Asset allocation as CSV', () => {
    it('lists each class with its value and percent, then the total', () => {
        const lines = allocationTableCsv(allocationByClass(), 'AssetClass').trimEnd().split('\r\n');
        expect(lines).toEqual([
            'Asset class,Value,%,Currency',
            'Equity,106321.80,71.5,USD',
            'Fixed income,38986.50,26.2,USD',
            'Cash,3412.50,2.3,USD',
            'Total,148720.80,100.0,USD',
        ]);
    });

    it('lists accounts in the server\'s order, by what they are worth together, not by their own figures', () => {
        const lines = allocationTableCsv(allocationByClass({
            buckets: [
                bucket('Brokerage', 500_000, 88.2, { bucketId: 'acct-brokerage' }),
                bucket('Yen Brokerage', 10_000_000, 11.8, { bucketId: 'acct-yen', currencyCode: 'JPY' }),
            ],
        }), 'Account').trimEnd().split('\r\n');
        expect(lines.slice(1, 3).map((l) => l.split(',')[0])).toEqual(['Brokerage', 'Yen Brokerage']);
    });

    it('lists a class\'s holdings and their total', () => {
        const lines = allocationHoldingsCsv(equityHoldings()).trimEnd().split('\r\n');
        expect(lines[0]).toBe('Security,Ticker,Account,Of position,Value,%,Currency');
        expect(lines[1]).toBe('US Total Market Index,,,100.0,87438.00,82.2,USD');
        expect(lines.at(-1)).toBe('Total,,,,106321.80,100.0,USD');
    });
});

describe('the Asset allocation tile', () => {
    const ID = 'report:catalog:allocation';

    it('draws the report\'s bars on its date, and they open nothing', async () => {
        const s = homeStub({ prefs: layoutWithTiles([{ id: ID }]) });
        s.on('GET', /\/reports\/allocation$/, (call: StubbedCall) => (call.search.has('asOf')
            ? allocationByClass()
            // The home Investments widget asks without an as-of.
            : allocationByClass({ buckets: [bucket('equity', 1, 100)] })));
        renderHome();

        const panel = await waitFor(() => {
            const frame = document.getElementById(widgetDomId(ID));
            expect(frame).not.toBeNull();
            return frame!;
        });
        expect(await within(panel).findByRole('heading', { level: 2, name: 'Asset allocation · as of today' })).toBeInTheDocument();
        const bars = await within(panel).findByRole('list', { name: 'Asset allocation by asset class' });
        expect(within(bars).getAllByRole('listitem')).toHaveLength(3);
        expect(within(bars).getByText('Fixed income')).toBeInTheDocument();
        expect(within(bars).queryAllByRole('button')).toEqual([]);
        const asked = s.callsTo('GET', /\/reports\/allocation$/).find((c) => c.search.has('asOf'))!.search;
        expect(asked.get('asOf')).toBe('Today');
        expect(asked.get('grouping')).toBe('AssetClass');
        expect(within(panel).getAllByRole('link').map((l) => l.textContent)).toEqual(['Open report →']);
    });
});
