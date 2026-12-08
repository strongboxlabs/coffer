import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { StubbedCall } from '@/lib/annotations/fetchStub';
import { formatCurrency, formatSignedChange } from '@/lib/money';

import { balancesAt, CLUB_TREASURY } from '../balances/balancesTestFixtures';
import { netWorthHistory, point } from './netWorthTestFixtures';
import { account, renderReportView } from './viewTestHarness';

// The Net worth report (ADR-0118 D5) through the real view, the server mocked at
// fetch with the server's wire shapes. Every name and figure is invented. Today is
// 2026-11-28.

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 28, 15, 0, 0));
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

const usd = (n: number) => formatCurrency(n, 'USD');
const YTD = 'kind=net-worth&bucket=Month&dateMode=Sliding&windowCount=1&windowUnit=Year&windowAlign=true';
const ACCOUNTS = [
    account({ id: CLUB_TREASURY, name: 'Club Treasury', accountType: 'bank', countsInNetWorth: false }),
    account({ id: 'acct-checking', name: 'Everyday Checking', accountType: 'bank' }),
];

function open(search = YTD, history = netWorthHistory()) {
    const { stub, router } = renderReportView(search, ACCOUNTS);
    stub.on('GET', /\/reports\/net-worth-history$/, history);
    stub.on('GET', /\/reports\/balances$/, (call: StubbedCall) => balancesAt(call.search.get('asOf')!));
    return { stub, router };
}

const table = () => screen.findByRole('table', { name: 'Net worth at each date' });

describe('Net worth, as a table', () => {
    it('keeps its notes directly under the table, whose box does not stretch to the page foot', async () => {
        open();
        const box = (await table()).closest('.overflow-auto')!;
        expect(box).not.toBeNull();
        expect(box).not.toHaveClass('flex-1');
    });

    it('asks the history for the range, the period and today, and says what it is', async () => {
        const { stub } = open();
        await table();
        const asked = stub.callsTo('GET', /\/reports\/net-worth-history$/).at(-1)!.search;
        expect(asked.get('dateMode')).toBe('Sliding');
        expect(asked.get('windowUnit')).toBe('Year');
        expect(asked.get('bucket')).toBe('Month');
        expect(asked.get('today')).toBe('2026-11-28');
        expect(asked.has('interval')).toBe(false);
        expect(screen.getByText('Net worth · monthly · year to date')).toBeInTheDocument();
    });

    it('lists each point newest first, with assets, liabilities, net worth and the change, today marked', async () => {
        open();
        const t = await table();
        const header = within(t).getAllByRole('columnheader').map((h) => h.textContent);
        expect(header).toEqual(['Date', 'Assets', 'Liabilities', 'Net worth', 'Change']);
        const rows = within(t).getAllByRole('row').slice(1);
        expect(rows).toHaveLength(11);
        expect(rows[0]).toHaveTextContent('2026-11-28today');
        expect(rows[0]).toHaveTextContent(usd(540_434.93));
        expect(rows[0]).toHaveTextContent(usd(-213_042.63));
        expect(rows[0]).toHaveTextContent(usd(327_392.30));
        expect(rows[0]).toHaveTextContent(formatSignedChange(3_597.17, 'USD'));
        expect(within(rows[1]!).getByRole('rowheader')).toHaveTextContent(/^2026-10-31$/);
        expect(rows[10]).toHaveTextContent('2026-01-31');
        // A fall reads as one.
        const fall = within(rows[3]!).getByText(formatSignedChange(-740.33, 'USD'));
        expect(fall).toHaveClass('text-state-danger');
    });

    it('says what the first change is against, and which account net worth leaves out', async () => {
        open();
        await table();
        expect(screen.getByText(`January's change is against 2025-12-31, when net worth was ${usd(289_904.66)}.`)).toBeInTheDocument();
        const note = screen.getByText(/is not counted in net worth\.$/);
        expect(note).toHaveTextContent('Club Treasury is not counted in net worth.');
        expect(within(note).getByRole('link', { name: 'Club Treasury' }))
            .toHaveAttribute('href', `/ledgers/ledger-1/accounts/${CLUB_TREASURY}`);
    });

    it('names several left-out accounts in one sentence, and none when nothing is left out', async () => {
        open(YTD, netWorthHistory({
            excludedAccounts: [
                { accountId: 'a', name: 'Club Treasury', balance: null },
                { accountId: 'b', name: 'Escrow Holding', balance: null },
            ],
        }));
        await table();
        expect(screen.getByText(/are not counted in net worth\.$/)).toHaveTextContent('Club Treasury and Escrow Holding are not counted in net worth.');
    });

    it('says the first change of another period plainly', async () => {
        open(`${YTD.replace('bucket=Month', 'bucket=Quarter')}`, netWorthHistory({
            interval: 'quarter',
            points: [point('2026-03-31', 509_870.12, -218_790.44, 291_079.68, 1_175.02), point('2026-06-30', 523_980.47, -216_890.20, 307_090.27, 16_010.59)],
            previous: point('2025-12-31', null, null, 289_904.66, null),
        }));
        await table();
        expect(screen.getByText(`The first change is against 2025-12-31, when net worth was ${usd(289_904.66)}.`)).toBeInTheDocument();
    });

    it('shows a dash for a point before the ledger began, and opens nothing there', async () => {
        open(YTD, netWorthHistory({
            points: [
                point('2026-01-31', null, null, null, null, { noHistory: true }),
                point('2026-02-28', 514_905.66, -219_322.80, 295_582.86, null),
            ],
            previous: null,
        }));
        const t = await table();
        const rows = within(t).getAllByRole('row').slice(1);
        expect(rows[1]).toHaveTextContent('2026-01-31————');
        expect(within(rows[1]!).queryByRole('button')).toBeNull();
        expect(screen.queryByText(/change is against/)).toBeNull();
    });

    it('offers Day only on a range of three months or less', async () => {
        open();
        await table();
        const period = screen.getByLabelText('Period');
        expect(within(period).getByRole('option', { name: 'Day' })).toBeDisabled();
        expect(period).toHaveAttribute('title', 'Day needs a range of 3 months or less');
    });

    it('asks for a range with a start before it runs', async () => {
        const { stub } = open('kind=net-worth&dateMode=Static');
        expect(await screen.findByText('Net worth needs a range with a start. Choose a range.')).toBeInTheDocument();
        expect(stub.callsTo('GET', /\/reports\/net-worth-history$/)).toEqual([]);
    });
});

describe('a point opens the balances behind it', () => {
    it('lists every account on that date by type, adding up to the point', async () => {
        const { stub } = open();
        const t = await table();
        const button = within(t).getByRole('button', { name: usd(323_795.13) });
        await userEvent.setup().click(button);

        const panel = await screen.findByRole('complementary', { name: 'Balances on 2026-10-31' });
        const asked = stub.callsTo('GET', /\/reports\/balances$/).at(-1)!.search;
        expect(asked.get('asOf')).toBe('2026-10-31');
        expect(asked.get('grouping')).toBe('Type');
        expect(asked.get('today')).toBe('2026-11-28');
        expect(button).toHaveAttribute('aria-current', 'true');

        // The panel's figure is the server's, the point's.
        expect(await within(panel).findByText(usd(323_795.13), { selector: '.text-xl' })).toBeInTheDocument();
        const groups = within(panel).getAllByRole('row').map((r) => r.textContent);
        expect(groups).toContain(`Banking${usd(23_007.90)}`);
        expect(groups).toContain(`Credit cards${usd(-845.30)}`);
        expect(groups).toContain(`Loans${usd(-213_012.87)}`);
        expect(groups.at(-1)).toBe(`Net worth${usd(323_795.13)}`);
        const club = within(panel).getByRole('row', { name: /Club Treasury/ });
        expect(within(club).getByText('Not in net worth')).toBeInTheDocument();
        expect(within(club).getByRole('link', { name: 'Club Treasury' }))
            .toHaveAttribute('href', `/ledgers/ledger-1/accounts/${CLUB_TREASURY}?focus=hdr-${CLUB_TREASURY}`);
        expect(within(club).getByRole('link', { name: 'Club Treasury' })).toHaveAttribute('title', 'Open register on 2026-10-31');
        // An opening balance has no transaction to land on: the register opens at its start.
        expect(within(panel).getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/ledgers/ledger-1/accounts/acct-home?focus=start');
        expect(within(panel).getByText('Banking subtotal includes Club Treasury, which net worth leaves out.')).toBeInTheDocument();
        expect(within(panel).getByRole('status')).toHaveTextContent('8 accounts');
        const openAs = within(panel).getByRole('link', { name: /Open as Account balances report/ });
        const href = new URL(openAs.getAttribute('href')!, 'http://x');
        expect(href.searchParams.get('kind')).toBe('balances');
        expect(href.searchParams.get('asOf')?.replace(/"/g, '')).toBe('2026-10-31');
        expect(within(panel).getByRole('button', { name: /Export CSV/ })).toBeInTheDocument();
    });

    it('asks the balances for the report\'s own accounts, and closes on Esc', async () => {
        const { stub } = open(`${YTD}&accountIds=acct-checking`);
        const t = await table();
        await userEvent.setup().click(within(t).getByRole('button', { name: usd(327_392.30) }));
        await screen.findByRole('complementary', { name: 'Balances on 2026-11-28' });
        expect(stub.callsTo('GET', /\/reports\/balances$/).at(-1)!.search.getAll('accountIds')).toEqual(['acct-checking']);
        fireEvent.keyDown(document.body, { key: 'Escape' });
        await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Balances on 2026-11-28' })).toBeNull());
    });
});

describe('Net worth, as a chart', () => {
    const CHART = `${YTD}&view=chart`;

    it('draws assets above zero and liabilities below for each point, today hatched, with its legend', async () => {
        open(CHART);
        const chart = await screen.findByRole('img', { name: /^Net worth at 11 points/ });
        const figure = chart.closest('figure')!;
        // Two bars a point: assets and liabilities.
        expect(chart.querySelectorAll('rect.fill-accent\\/55, g[data-hatched] rect.fill-accent\\/55').length).toBeGreaterThanOrEqual(11);
        expect(chart.querySelectorAll('[data-hatched="true"]')).toHaveLength(2);
        expect(figure.querySelectorAll('[data-net-worth-marker]')).toHaveLength(11);
        const legend = within(figure).getByRole('list', { name: 'Legend' });
        expect(within(legend).getAllByRole('listitem').map((i) => i.textContent))
            .toEqual(['Assets', 'Liabilities', 'Net worth', 'Today, to date']);
        expect(figure.querySelector('[data-axis-labels]')).toHaveTextContent('JanFebMarAprMayJunJulAugSepOctNov 28');
        expect(screen.getByText(/is not counted in net worth\.$/)).toHaveTextContent('Club Treasury is not counted in net worth.');
    });

    it('says a point\'s three figures when pointed at, and opens its balances when clicked', async () => {
        const { stub } = open(CHART);
        await screen.findByRole('img', { name: /^Net worth at 11 points/ });
        const column = screen.getByRole('button', { name: /^2026-10-31 · Assets/ });
        fireEvent.mouseEnter(column);
        const tip = screen.getByRole('tooltip');
        expect(tip).toHaveTextContent(
            `2026-10-31 · Assets ${usd(537_653.30)} · Liabilities ${usd(-213_858.17)} · Net worth ${usd(323_795.13)}Click for balances`);
        await userEvent.setup().click(column);
        await screen.findByRole('complementary', { name: 'Balances on 2026-10-31' });
        expect(stub.callsTo('GET', /\/reports\/balances$/).at(-1)!.search.get('asOf')).toBe('2026-10-31');
    });

    it('marks the point pointed at and the open one with a band behind and an accent outline, never a wash over the bars', async () => {
        open(CHART);
        const chart = await screen.findByRole('img', { name: /^Net worth at 11 points/ });
        const figure = chart.closest('figure')!;
        const column = screen.getByRole('button', { name: /^2026-10-31 · Assets/ });
        // The control over the column is transparent: a fill on it would wash the bars out.
        expect(column.className).not.toMatch(/\bbg-|hover:bg-|ring-/);
        expect(figure.querySelector('[data-point-band]')).toBeNull();

        fireEvent.mouseEnter(column);
        const band = figure.querySelector('[data-point-band="2026-10-31"]')!;
        const outline = figure.querySelector('[data-point-outline="2026-10-31"]')!;
        expect(band).toHaveClass('bg-surface-hover/55');
        expect(outline).toHaveClass('border-2', 'border-accent');
        // The band is beneath the bars, the outline over them.
        expect(band.compareDocumentPosition(chart) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(outline.compareDocumentPosition(chart) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();

        fireEvent.mouseLeave(column);
        expect(figure.querySelector('[data-point-outline]')).toBeNull();
        await userEvent.setup().click(column);
        await screen.findByRole('complementary', { name: 'Balances on 2026-10-31' });
        fireEvent.mouseLeave(column);
        // The open point stays marked.
        expect(figure.querySelector('[data-point-outline="2026-10-31"]')).not.toBeNull();
        expect(figure.querySelector('[data-point-band="2026-10-31"]')).not.toBeNull();
    });
});
