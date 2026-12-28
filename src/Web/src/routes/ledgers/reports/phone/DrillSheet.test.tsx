import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { POSITIONS, SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import type { ReportLine } from '@/types/report';

import {
    CARD_B, DINING, EXPORT_TOO_LARGE_DETAIL, TAG_A, exportTooLarge, line, page,
} from '../reportLinesTestFixtures';
import { groupTotal } from '../reportTestFixtures';
import { historyIndex, installFrameHarness, settle } from './frameTestKit';
import { IncomeExpensesPhone } from './kinds/IncomeExpensesPhone';
import {
    LEDGER, QUARTERLY, YTD_SUMMARY, captureDownloads, cell, figure, readBlob, renderView, summaryOf,
} from './kinds/kindsTestKit';

installFrameHarness();

// The drill sheet (ADR-0135): the transactions behind one figure, opened from Income and Expenses. The server
// is mocked at `fetch`; every name and figure is invented.

/** Dining's 2026-Q3: a dollar line, and a euro line with a tax date, a memo, a tag and a Split. */
const DINING_Q3: ReportLine[] = [
    line({ postedAt: '2026-09-27T00:00:00Z', taxDate: '2026-09-27', accountId: CARD_B, accountName: 'Card B', payee: 'Payee A', amount: 18.4, convertedAmount: 18.4 }),
    line({
        postedAt: '2026-08-29T00:00:00Z', transactedAt: '2026-08-27', taxDate: '2026-08-27', accountId: CARD_B, accountName: 'Card B',
        payee: 'Payee C', memo: 'Memo C', tags: ['Tag A'], isSplit: true, amount: 54, currencyCode: 'EUR', convertedAmount: 43.34,
    }),
];

async function openDining(opts: Parameters<typeof renderView>[2] = {}, shown: string | ((name: string) => boolean) = '$61.75') {
    const user = userEvent.setup();
    const view = renderView(IncomeExpensesPhone, QUARTERLY, {
        summary: () => YTD_SUMMARY,
        lines: () => page(DINING_Q3, { total: 61.75 }),
        ...opts,
    });
    await screen.findByRole('table');
    await user.click(figure('Dining', shown));
    const sheet = await screen.findByRole('dialog', { name: 'Dining · 2026-Q3' });
    return { user, sheet, ...view };
}

describe('the lines behind a figure', () => {
    it('opens as a tall sheet with the server\'s figure and the count, never a sum made here', async () => {
        const { sheet } = await openDining();
        await within(sheet).findByText('2 transactions');
        // The server's total for the figure is shown, not the sum of the lines' converted amounts, which differs by a cent.
        expect(within(sheet).getByText('$61.75')).toBeInTheDocument();
        expect(within(sheet).queryByText('$61.74')).toBeNull();
        expect(within(sheet).getByText('Showing all 2')).toBeInTheDocument();
    });

    it('draws one card per posting: date and tax date, payee, category, account, tags, memo, amounts', async () => {
        const { sheet } = await openDining();
        await within(sheet).findByText('2 transactions');
        const cards = within(sheet).getAllByRole('listitem');
        expect(cards).toHaveLength(2);
        const euro = cards[1]!;
        expect(euro).toHaveTextContent('Aug 29');
        expect(euro).toHaveTextContent('tax Aug 27');
        expect(within(euro).getByText('Card B')).toBeInTheDocument();
        expect(within(euro).getByText('Memo C')).toBeInTheDocument();
        expect(within(euro).getByText('Split')).toBeInTheDocument();
        expect(within(euro).getByText('Dining')).toBeInTheDocument();
        expect(within(euro).getByTitle('Tag A')).toBeInTheDocument();
        // Its own amount, and under it what the report counted in dollars; a dollar line says nothing more.
        expect(within(euro).getByText(/€54\.00/)).toBeInTheDocument();
        expect(within(euro).getByText('$43.34 counted')).toBeInTheDocument();
        expect(cards[0]).not.toHaveTextContent('counted');
        // The counted line is the phone's 13px note, not the desktop's 11px.
        expect(within(euro).getByText('$43.34 counted')).toHaveClass('text-[0.8125rem]');
    });

    it('gives each date a column of one width, with its tax date smaller, so the payees stand in one column', async () => {
        const { sheet } = await openDining();
        await within(sheet).findByText('2 transactions');
        const [plain, taxed] = within(sheet).getAllByRole('listitem');
        for (const card of [plain!, taxed!]) {
            const row = card.firstElementChild!;
            const dateColumn = row.firstElementChild!;
            // The same fixed width whatever the date and its tax line measure, and a payee in the next column.
            expect(dateColumn).toHaveClass('w-fixed-52px', 'shrink-0');
            expect(dateColumn.nextElementSibling).toContainElement(within(card).getByRole('link'));
        }
        expect(within(taxed!).getByText('tax Aug 27')).toHaveClass('text-[0.625rem]');
    });

    it('says "no rate" under an amount whose conversion needed a rate that is missing', async () => {
        const { sheet } = await openDining({
            lines: () => page([line({ payee: 'Payee J', amount: 5000, currencyCode: 'JPY', convertedAmount: null })], { total: null, rateUnavailable: [] }),
        });
        const card = (await within(sheet).findAllByRole('listitem'))[0]!;
        expect(card).toHaveTextContent('¥5,000');
        expect(card).toHaveTextContent('no rate');
        // And the figure it adds up to is withheld, not shown as zero.
        expect(within(sheet).queryByText('$0.00')).toBeNull();
    });

    it('names the tag a line is counted under, as the desktop does', async () => {
        const { sheet } = await openDining({
            lines: () => page([line({ payee: 'Payee T', tags: ['Tag A'], countedTag: { id: TAG_A, name: 'Tag A' } })], { total: 10 }),
        });
        expect(await within(sheet).findByText('Counted under Tag A')).toBeInTheDocument();
    });

    it('makes the payee a 44px link to the account\'s register with the row focused', async () => {
        const { sheet } = await openDining();
        await within(sheet).findByText('2 transactions');
        const link = within(sheet).getByRole('link', { name: 'Payee C' });
        expect(link).toHaveClass('min-h-control-44px');
        const href = new URL(link.getAttribute('href')!, 'http://x');
        expect(href.pathname).toBe(`/ledgers/${LEDGER}/accounts/${CARD_B}`);
        expect(href.searchParams.get('focus')).toBe(DINING_Q3[1]!.headerId);
    });

    it('gives its history entry back before the register is opened, so Back returns to the report', async () => {
        const { sheet, user, router } = await openDining();
        await within(sheet).findByText('2 transactions');
        const before = historyIndex();

        await user.click(within(sheet).getByRole('link', { name: 'Payee C' }));
        await waitFor(() => expect(router.state.location.pathname).toBe(`/ledgers/${LEDGER}/accounts/${CARD_B}`));
        await settle();
        // One step past the report, as a plain link would leave it: the sheet's entry is not between them.
        expect(historyIndex()).toBe(before);
        expect(screen.queryByRole('dialog')).toBeNull();
        window.history.back();
        await waitFor(() => expect(router.state.location.pathname).toBe(`/ledgers/${LEDGER}/reports/view`));
    });

    it('says when nothing makes up the figure', async () => {
        const { sheet } = await openDining({ lines: () => page([], { total: 0 }) });
        expect(await within(sheet).findByText('No transactions make up this figure.')).toBeInTheDocument();
    });

    it('says a failed read in the list\'s words and tries again', async () => {
        let fail = true;
        const { sheet, user } = await openDining({
            lines: () => (fail ? new Response(JSON.stringify({ detail: 'It broke.' }), { status: 500 }) : page(DINING_Q3, { total: 61.75 })),
        });
        await within(sheet).findByRole('alert');
        fail = false;
        await user.click(within(sheet).getByRole('button', { name: 'Try again' }));
        expect(await within(sheet).findByText('2 transactions')).toBeInTheDocument();
    });
});

describe('a hundred at a time', () => {
    it('reads the next hundred on Load more, says how many are shown, and drops the button at the end', async () => {
        const many = Array.from({ length: 150 }, (_, i) => line({ payee: `Payee ${i}`, amount: 1 + i }));
        const { sheet, user, stub } = await openDining({
            lines: (call) => (call.search.get('offset') === '100'
                ? page(many.slice(100), { count: 150, total: 99, offset: 100, hasMore: false })
                : page(many.slice(0, 100), { count: 150, total: 99, offset: 0, limit: 100, hasMore: true })),
        });
        await within(sheet).findByText('150 transactions');
        expect(within(sheet).getAllByRole('listitem')).toHaveLength(100);
        expect(within(sheet).getByText('Showing 100 of 150')).toBeInTheDocument();

        await user.click(within(sheet).getByRole('button', { name: 'Load more' }));
        expect(await within(sheet).findByText('Showing all 150')).toBeInTheDocument();
        expect(within(sheet).getAllByRole('listitem')).toHaveLength(150);
        expect(stub.callsTo('GET', /\/reports\/lines$/).at(-1)!.search.get('offset')).toBe('100');
        expect(within(sheet).queryByRole('button', { name: 'Load more' })).toBeNull();
    });
});

describe('Export CSV and Open as Transactions report', () => {
    it('saves the server\'s file byte for byte, under the report and figure\'s name, asking for no one page', async () => {
        const csv = 'Posted date,Payee,Amount\r\n2026-09-27,Payee A,18.40\r\n';
        const saved = captureDownloads();
        const { sheet, user, stub } = await openDining({
            csv: () => new Response(csv, { status: 200, headers: { 'Content-Type': 'text/csv; charset=utf-8' } }),
        });
        await within(sheet).findByText('2 transactions');

        await user.click(within(sheet).getByRole('button', { name: 'Export CSV' }));
        await waitFor(() => expect(saved.names).toEqual(['Income and Expenses Dining 2026-Q3 transactions.csv']));
        expect(await readBlob(saved.blobs[0]!)).toBe(csv);
        const asked = stub.callsTo('GET', /\/reports\/lines\.csv$/)[0]!.search;
        expect(asked.get('drillGroupId')).toBe(DINING);
        expect(asked.get('drillPeriod')).toBe('2026-Q3');
        expect(asked.has('offset')).toBe(false);
    });

    it('says the server\'s refusal of a file too large above its buttons, and saves nothing', async () => {
        const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        const { sheet, user, stub } = await openDining({ csv: () => exportTooLarge() });
        await within(sheet).findByText('2 transactions');

        await user.click(within(sheet).getByRole('button', { name: 'Export CSV' }));
        const alert = await within(sheet).findByRole('alert');
        expect(alert.textContent).toBe(EXPORT_TOO_LARGE_DETAIL);
        expect(stub.callsTo('GET', /\/reports\/lines\.csv$/)).toHaveLength(1);
        expect(click).not.toHaveBeenCalled();
    });

    it('opens the lines as a Transactions report that comes back to this one, leaving through the sheet\'s entry', async () => {
        const { sheet, user, router } = await openDining();
        await within(sheet).findByText('2 transactions');
        const before = historyIndex();

        const link = within(sheet).getByRole('link', { name: /Open as Transactions report/ });
        expect(link).toHaveClass('h-control-48px');
        await user.click(link);
        await waitFor(() => expect((router.state.location.search as Record<string, unknown>).kind).toBe('transactions'));
        await settle();
        const search = router.state.location.search as { back?: { groupBy?: string } };
        expect(search.back?.groupBy).toBe('Category');
        expect(historyIndex()).toBe(before);
    });
});

describe('closing', () => {
    it('closes with its Close, and the report is as it was', async () => {
        const { sheet, user } = await openDining();
        await user.click(within(sheet).getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(screen.getByRole('table')).toBeInTheDocument();
    });

    it('closes when the request changes: the figure belongs to the question that drew it', async () => {
        const { sheet, router } = await openDining();
        await within(sheet).findByText('2 transactions');
        await router.navigate({
            to: '/ledgers/$ledgerId/reports/view', params: { ledgerId: LEDGER },
            search: (prev: Record<string, unknown>) => ({ ...prev, bucket: 'Month' }), replace: true,
        } as never);
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });
});

describe('a line\'s amount over the boundary positions', () => {
    const CASES = POSITIONS.flatMap((position) => (Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[]).map((currency) => ({
        position, currency, places: SHAPE_CURRENCIES[currency],
    })));

    it.each(CASES)('prints $position.name in $currency as the server sent it, to the currency\'s places', async ({ position, currency, places }) => {
        // The line's amount at the currency's places, as the server rounds it: the shape's quantity as money.
        const amount = Number(Number(position.quantity).toFixed(places));
        const expected = new Intl.NumberFormat('en-US', {
            style: 'currency', currency, minimumFractionDigits: places, maximumFractionDigits: places,
        }).format(amount).replace(/\s/g, ' ');
        const { sheet } = await openDining({
            currency,
            summary: () => summaryOf({
                rows: [cell('2026-Q3', DINING, ['Dining'], amount, { currencyCode: currency })],
                total: amount, currencyCode: currency,
                groupTotals: [groupTotal({ groupId: DINING, groupName: 'Dining', amount, currencyCode: currency, percent: 100 })],
                periodTotals: [{ period: '2026-Q3', amount }],
            }),
            lines: () => page([line({ amount, currencyCode: currency, convertedAmount: amount })], { total: amount, currencyCode: currency }),
        }, (name) => name.replace(/\s/g, ' ') === expected);
        const card = (await within(sheet).findAllByRole('listitem'))[0]!;
        expect(card.textContent!.replace(/\s/g, ' ')).toContain(expected);
        // Counted in its own currency, there is no second line.
        expect(card).not.toHaveTextContent('counted');
    });
});
