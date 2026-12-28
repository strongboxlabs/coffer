import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { StubbedCall } from '@/lib/annotations/fetchStub';
import { POSITIONS, SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { formatCurrency, formatSignedChange } from '@/lib/money';
import type { NetWorthHistory } from '@/lib/types';

import { balancesAt, CLUB_TREASURY, row } from '../../balances/balancesTestFixtures';
import { balancesTableCsv } from '../../balances/balancesModel';
import { netWorthTableCsv } from '../../netWorth/netWorthModel';
import { netWorthHistory, point } from '../../netWorth/netWorthTestFixtures';
import { historyIndex, installFrameHarness, settle } from '../frameTestKit';
import { NetWorthPhone } from './NetWorthPhone';
import { LEDGER, basisText, captureDownloads, named, readBytes, renderView, spaced } from './kindsTestKit';

installFrameHarness();

// The Net worth report on a phone (ADR-0135): the desktop's report over `useNetWorthReport` in the report
// frame, as the table (default) and as the bars whose taps select a date. The server is mocked at `fetch`;
// every name and figure is invented. Today is 2026-11-28.

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 28, 15, 0, 0));
});
afterEach(() => {
    vi.useRealTimers();
});

const usd = (n: number) => formatCurrency(n, 'USD');
const YTD = 'kind=net-worth&bucket=Month&dateMode=Sliding&windowCount=1&windowUnit=Year&windowAlign=true';
const CHART = `${YTD}&view=chart`;
const TABLE_NAME = 'Net worth at each date';

function open(search = YTD, history: NetWorthHistory = netWorthHistory(), balances?: (call: StubbedCall) => unknown) {
    return renderView(NetWorthPhone, search, {
        netWorth: () => history,
        balances: balances ?? ((call) => balancesAt(call.search.get('asOf')!)),
    });
}
const table = () => screen.findByRole('table', { name: TABLE_NAME });
const rowsOf = (t: HTMLElement) => within(t).getAllByRole('row').slice(1);

describe('as a table', () => {
    it('draws the desktop table for a thumb: a "Tap" hint, 44px rows, the Date column held, newest first', async () => {
        open();
        const t = await table();
        expect(screen.getByText('Tap for balances')).toBeInTheDocument();
        expect(screen.queryByText(/Click/)).toBeNull();
        expect(within(t).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Date', 'Assets', 'Liabilities', 'Net worth', 'Change']);
        for (const r of within(t).getAllByRole('row')) expect(r).toHaveClass('h-control-44px');
        const rows = rowsOf(t);
        expect(rows).toHaveLength(11);
        expect(rows[0]).toHaveTextContent('2026-11-28today');
        expect(rows[0]).toHaveTextContent(usd(540_434.93));
        expect(rows[0]).toHaveTextContent(usd(-213_042.63));
        expect(rows[0]).toHaveTextContent(formatSignedChange(3_597.17, 'USD'));
        expect(within(rows[0]!).getByRole('rowheader')).toHaveClass('sticky', 'left-0');
        expect(within(rows[10]!).getByRole('rowheader')).toHaveTextContent(/^2026-01-31$/);
        expect(within(rows[0]!).getByRole('button', { name: usd(327_392.30) })).toHaveClass('h-control-44px');
    });

    it('asks the history for the range, the period and today', async () => {
        const { stub } = open();
        await table();
        const asked = stub.callsTo('GET', /\/reports\/net-worth-history$/).at(-1)!.search;
        expect([asked.get('dateMode'), asked.get('windowUnit'), asked.get('bucket'), asked.get('today')])
            .toEqual(['Sliding', 'Year', 'Month', '2026-11-28']);
    });

    it('reds a change only where the desktop does: a fall, and nothing else', async () => {
        open();
        const t = await table();
        const red = [...t.querySelectorAll('[class*="text-state-danger"]')];
        // Anchored on the two falls of the year, found by their figures: they are the only red in the table.
        const falls = [formatSignedChange(-4_503.18, 'USD'), formatSignedChange(-740.33, 'USD')];
        expect(red.map((e) => e.textContent)).toEqual([falls[1], falls[0]]);
        // Liabilities are negative figures and print plain.
        expect(within(rowsOf(t)[0]!).getByText(usd(-213_042.63))).not.toHaveClass('text-state-danger');
    });

    it('says what the first change is against, and which account net worth leaves out', async () => {
        open();
        await table();
        expect(screen.getByText(`January's change is against 2025-12-31, when net worth was ${usd(289_904.66)}.`)).toBeInTheDocument();
        const note = screen.getByText(/is not counted in net worth\.$/);
        expect(note).toHaveTextContent('Club Treasury is not counted in net worth.');
        expect(within(note).getByRole('link', { name: 'Club Treasury' })).toHaveAttribute('href', `/ledgers/${LEDGER}/accounts/${CLUB_TREASURY}`);
    });

    it('shows a dash for a point before the ledger began, and opens nothing there', async () => {
        open(YTD, netWorthHistory({
            points: [point('2026-01-31', null, null, null, null, { noHistory: true }), point('2026-02-28', 514_905.66, -219_322.80, 295_582.86, null)],
            previous: null,
        }));
        const t = await table();
        const rows = rowsOf(t);
        expect(rows[1]).toHaveTextContent('2026-01-31————');
        expect(within(rows[1]!).queryByRole('button')).toBeNull();
        expect(within(rows[0]!).getByRole('button', { name: usd(295_582.86) })).toBeInTheDocument();
    });

    it('asks for a range with a start before it runs', async () => {
        const { stub } = open('kind=net-worth&dateMode=Static');
        expect(await screen.findByText('Net worth needs a range with a start. Choose a range.')).toBeInTheDocument();
        expect(stub.callsTo('GET', /\/reports\/net-worth-history$/)).toEqual([]);
    });

    it('says a failure with Try again, and when nothing is in range', async () => {
        const user = userEvent.setup();
        let answer: unknown = new Response(JSON.stringify({ detail: 'It broke.' }), { status: 500 });
        const { stub } = renderView(NetWorthPhone, YTD, { netWorth: () => answer });
        await screen.findByRole('alert');
        answer = netWorthHistory({ points: [], previous: null });
        await user.click(screen.getByRole('button', { name: 'Try again' }));
        expect(await screen.findByText('Nothing in this range. Widen the range.')).toBeInTheDocument();
        expect(stub.callsTo('GET', /\/reports\/net-worth-history$/).length).toBeGreaterThanOrEqual(2);
    });
});

describe('a point\'s balances', () => {
    async function openOct() {
        const user = userEvent.setup();
        const view = open();
        const t = await table();
        const before = historyIndex();
        await user.click(within(t).getByRole('button', { name: usd(323_795.13) }));
        const sheet = within(await screen.findByRole('dialog', { name: 'Balances on 2026-10-31' }));
        return { ...view, user, sheet, before };
    }

    it('opens in a sheet named for the day, over the report\'s own read of that day', async () => {
        const { stub, sheet } = await openOct();
        const asked = stub.callsTo('GET', /\/reports\/balances$/).at(-1)!.search;
        expect([asked.get('asOf'), asked.get('grouping'), asked.get('today')]).toEqual(['2026-10-31', 'Type', '2026-11-28']);
        expect(await sheet.findByText(usd(323_795.13), { selector: '.text-xl' })).toBeInTheDocument();
        expect(sheet.getByRole('status')).toHaveTextContent('8 accounts');
        expect(sheet.getByRole('status')).toHaveClass('ml-auto');
    });

    it('reads at 16px, the names and the figures alike: the sheet is a phone list, not the desktop\'s panel', async () => {
        const { sheet } = await openOct();
        await sheet.findByText(usd(323_795.13), { selector: '.text-xl' });
        expect(sheet.getByRole('table', { name: 'Balances on 2026-10-31' })).toHaveClass('text-base');
        expect(sheet.getByRole('table', { name: 'Balances on 2026-10-31' })).not.toHaveClass('text-sm');
    });

    it('asks for the report\'s own accounts', async () => {
        const user = userEvent.setup();
        const { stub } = open(`${YTD}&accountIds=acct-checking`);
        const t = await table();
        await user.click(within(t).getByRole('button', { name: usd(327_392.30) }));
        await screen.findByRole('dialog', { name: 'Balances on 2026-11-28' });
        await waitFor(() => expect(stub.callsTo('GET', /\/reports\/balances$/).length).toBeGreaterThan(0));
        expect(stub.callsTo('GET', /\/reports\/balances$/).at(-1)!.search.getAll('accountIds')).toEqual(['acct-checking']);
    });

    it('lists each type with its subtotal, net worth last, the left-out account marked, and the desktop\'s note', async () => {
        const { sheet } = await openOct();
        await sheet.findByText(usd(323_795.13), { selector: '.text-xl' });
        const rows = sheet.getAllByRole('row').map((r) => r.textContent);
        expect(rows).toContain(`Banking${usd(23_007.90)}`);
        expect(rows).toContain(`Credit cards${usd(-845.30)}`);
        expect(rows).toContain(`Loans${usd(-213_012.87)}`);
        expect(rows.at(-1)).toBe(`Net worth${usd(323_795.13)}`);
        const club = sheet.getByRole('row', { name: /Club Treasury/ });
        expect(within(club).getByText('Not in net worth')).toBeInTheDocument();
        expect(sheet.getByText('Banking subtotal includes Club Treasury, which net worth leaves out.')).toBeInTheDocument();
        expect(sheet.getByText('Tap an account to open its register on 2026-10-31.')).toBeInTheDocument();
        // Names are 44px register links; no hover title, no colour on a negative figure.
        const link = sheet.getByRole('link', { name: 'Club Treasury' });
        expect(link).toHaveClass('min-h-control-44px');
        expect(link).toHaveAttribute('href', `/ledgers/${LEDGER}/accounts/${CLUB_TREASURY}?focus=hdr-${CLUB_TREASURY}`);
        expect(sheet.getByRole('link', { name: 'Home' })).toHaveAttribute('href', `/ledgers/${LEDGER}/accounts/acct-home?focus=start`);
    });

    it('leaves the sheet through its history entry when an account is opened, so the register is one step on', async () => {
        const { sheet, user, before } = await openOct();
        await sheet.findByText(usd(323_795.13), { selector: '.text-xl' });
        await user.click(sheet.getByRole('link', { name: 'Everyday Checking' }));
        expect(await screen.findByText('Register page')).toBeInTheDocument();
        await settle();
        expect(screen.queryByRole('dialog')).toBeNull();
        // One entry on from the report, not two: the sheet's own was given back.
        expect(historyIndex()).toBe(before + 1);
    });

    it('opens as an Account balances report on that day, a 48px link', async () => {
        const { sheet } = await openOct();
        await sheet.findByText(usd(323_795.13), { selector: '.text-xl' });
        const openAs = sheet.getByRole('link', { name: /Open as Account balances report/ });
        expect(openAs).toHaveClass('h-control-48px');
        const href = new URL(openAs.getAttribute('href')!, 'http://x');
        expect(href.searchParams.get('kind')).toBe('balances');
        expect(href.searchParams.get('asOf')?.replace(/"/g, '')).toBe('2026-10-31');
    });

    it('exports what the table shows: the desktop\'s file, byte for byte, with its byte-order mark, named for the day', async () => {
        const saved = captureDownloads();
        const { sheet, user } = await openOct();
        await sheet.findByText(usd(323_795.13), { selector: '.text-xl' });
        await user.click(sheet.getByRole('button', { name: 'Export CSV' }));
        await waitFor(() => expect(saved.blobs).toHaveLength(1));
        expect(await readBytes(saved.blobs[0]!)).toEqual([...new TextEncoder().encode(`\uFEFF${balancesTableCsv(balancesAt('2026-10-31'))}`)]);
        expect(saved.names).toEqual(['Balances on 2026-10-31.csv']);
    });

    it('closes with its Close, and the report is as it was', async () => {
        const { sheet, user } = await openOct();
        await user.click(sheet.getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(screen.getByRole('table', { name: TABLE_NAME })).toBeInTheDocument();
    });

    it('says a failure to read the balances, in the sheet', async () => {
        const user = userEvent.setup();
        open(YTD, netWorthHistory(), () => new Response(JSON.stringify({ detail: 'It broke.' }), { status: 500 }));
        const t = await table();
        await user.click(within(t).getByRole('button', { name: usd(323_795.13) }));
        const sheet = within(await screen.findByRole('dialog', { name: 'Balances on 2026-10-31' }));
        expect(await sheet.findByRole('alert')).toHaveTextContent('It broke.');
    });

    it('prints each account in its own currency and adds nothing across them', async () => {
        const user = userEvent.setup();
        open(YTD, netWorthHistory(), () => ({
            ...balancesAt(),
            groups: [{
                key: 'bank', folderPath: null, subtotal: 1_234.56, rateUnavailable: [],
                accounts: [
                    row({ accountId: 'acct-e', name: 'Savings E', accountType: 'bank', balance: 1_000.5, currencyCode: 'EUR' }),
                    row({ accountId: 'acct-f', name: 'Savings F', accountType: 'bank', balance: 50_000, currencyCode: 'JPY' }),
                ],
            }],
            netWorth: 1_234.56, groupsTotal: 1_234.56, excludedAccounts: [],
        }));
        const t = await table();
        await user.click(within(t).getByRole('button', { name: usd(323_795.13) }));
        const sheet = within(await screen.findByRole('dialog', { name: 'Balances on 2026-10-31' }));
        await sheet.findByText('Savings E');
        expect(within(sheet.getByRole('row', { name: /Savings E/ })).getByText(named('€1,000.50'))).toBeInTheDocument();
        expect(within(sheet.getByRole('row', { name: /Savings F/ })).getByText(named('¥50,000'))).toBeInTheDocument();
        expect(sheet.getByRole('row', { name: /^Net worth/ })).toHaveTextContent(usd(1_234.56));
        expect(sheet.queryByText(/51,000/)).toBeNull();
    });
});

describe('as a chart', () => {
    const column = (day: string) => screen.getByRole('button', { name: new RegExp(`^${day} · Assets`) });

    it('says to tap a bar, and has no hover: a pointer over a column says nothing and a legend is 13px', async () => {
        const user = userEvent.setup();
        open(CHART);
        await screen.findByRole('img', { name: /^Net worth at 11 points/ });
        expect(screen.getByText('Tap a bar to select a date.')).toBeInTheDocument();
        expect(screen.queryByText(/Click/)).toBeNull();
        await user.hover(column('2026-10-31'));
        // Anchored on the column found, hovered: no tooltip.
        expect(screen.queryByRole('tooltip')).toBeNull();
        const legend = screen.getByRole('list', { name: 'Legend' });
        expect(within(legend).getAllByRole('listitem').map((i) => i.textContent)).toEqual(['Assets', 'Liabilities', 'Net worth', 'Today, to date']);
        expect(legend.className).toContain('text-[0.8125rem]');
    });

    it('selects a date on a tap, and says its three figures under the chart; it opens nothing yet', async () => {
        const user = userEvent.setup();
        const { stub } = open(CHART);
        await screen.findByRole('img', { name: /^Net worth at 11 points/ });
        await user.click(column('2026-10-31'));
        expect(screen.getByText(/^Selected Oct 31:/)).toHaveTextContent(`Selected Oct 31: ${usd(323_795.13)}`);
        expect(screen.getByText(/^Selected Oct 31:/).nextElementSibling)
            .toHaveTextContent(`Assets ${usd(537_653.30)} · Liabilities ${usd(-213_858.17)}`);
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(stub.callsTo('GET', /\/reports\/balances$/)).toHaveLength(0);
        expect(screen.queryByText('Tap a bar to select a date.')).toBeNull();
    });

    it('draws the selection as 13px sans words with mono figures, the net worth the bold one', async () => {
        const user = userEvent.setup();
        open(CHART);
        await screen.findByRole('img', { name: /^Net worth at 11 points/ });
        await user.click(column('2026-10-31'));

        const selected = screen.getByText(/^Selected Oct 31:/);
        const assets = selected.nextElementSibling!;
        // The words: sans (no mono on the line), muted, at the note size; the figures: mono and full strength.
        for (const line of [selected, assets]) {
            expect(line).not.toHaveClass('font-mono');
            expect(line).toHaveClass('text-text-muted');
            expect(line.parentElement).toHaveClass('text-[0.8125rem]');
        }
        const [net] = [...selected.querySelectorAll('span')];
        expect(net).toHaveTextContent(usd(323_795.13));
        expect(net).toHaveClass('font-mono', 'font-semibold', 'text-text');
        const [assetsFigure, liabilitiesFigure] = [...assets.querySelectorAll('span')];
        expect(assetsFigure).toHaveTextContent(usd(537_653.30));
        expect(liabilitiesFigure).toHaveTextContent(usd(-213_858.17));
        for (const figure of [assetsFigure, liabilitiesFigure]) {
            expect(figure).toHaveClass('font-mono', 'text-text');
            expect(figure).not.toHaveClass('font-semibold');
        }
    });

    it('moves the selection to another tap, and "Show balances →" opens that date\'s balances in the sheet', async () => {
        const user = userEvent.setup();
        const { stub } = open(CHART);
        await screen.findByRole('img', { name: /^Net worth at 11 points/ });
        await user.click(column('2026-10-31'));
        await user.click(column('2026-09-30'));
        expect(screen.getByText(/^Selected Sep 30:/)).toHaveTextContent(`Selected Sep 30: ${usd(316_917.09)}`);
        await user.click(screen.getByRole('button', { name: 'Show balances →' }));
        await screen.findByRole('dialog', { name: 'Balances on 2026-09-30' });
        expect(stub.callsTo('GET', /\/reports\/balances$/).at(-1)!.search.get('asOf')).toBe('2026-09-30');
    });

    it('lets the selection go when the question changes: it belongs to the request that drew it', async () => {
        const user = userEvent.setup();
        const { router } = open(CHART);
        await screen.findByRole('img', { name: /^Net worth at 11 points/ });
        await user.click(column('2026-10-31'));
        expect(screen.getByText(/^Selected Oct 31:/)).toBeInTheDocument();
        await router.navigate({
            to: '/ledgers/$ledgerId/reports/view', params: { ledgerId: LEDGER },
            search: (prev: Record<string, unknown>) => ({ ...prev, bucket: 'Quarter' }), replace: true,
        } as never);
        await waitFor(() => expect(screen.queryByText(/^Selected Oct 31:/)).toBeNull());
        expect(await screen.findByText('Tap a bar to select a date.')).toBeInTheDocument();
    });
});

describe('the export', () => {
    it('saves the desktop\'s table file, byte for byte, with its byte-order mark', async () => {
        const user = userEvent.setup();
        const saved = captureDownloads();
        open();
        await table();
        await user.click(screen.getByRole('button', { name: 'More' }));
        const sheet = await screen.findByRole('dialog', { name: 'Net worth' });
        await user.click(await within(sheet).findByRole('button', { name: /Table as CSV/ }));
        await waitFor(() => expect(saved.blobs).toHaveLength(1));
        expect(await readBytes(saved.blobs[0]!)).toEqual([...new TextEncoder().encode(`\uFEFF${netWorthTableCsv(netWorthHistory())}`)]);
    });
});

describe('every figure over the boundary positions', () => {
    const CASES = POSITIONS.flatMap((position) => (Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[]).map((currency) => ({
        position, currency, places: SHAPE_CURRENCIES[currency],
    })));

    it.each(CASES)('prints $position.name in $currency to the currency\'s places', async ({ position, currency, places }) => {
        const amount = Number(basisText(position, places));
        const format = (n: number) => spaced(new Intl.NumberFormat('en-US', {
            style: 'currency', currency, minimumFractionDigits: places, maximumFractionDigits: places,
        }).format(n));
        open(YTD, netWorthHistory({
            currencyCode: currency,
            points: [point('2026-11-28', amount, -amount, amount, amount)],
            previous: null,
        }));
        const t = await table();
        const only = rowsOf(t)[0]!;
        const text = spaced(only.textContent ?? '');
        expect(text).toContain(format(amount));
        expect(text).toContain(format(-amount));
        expect(within(only).getByRole('button', { name: named(format(amount)) })).toBeInTheDocument();
    });
});
