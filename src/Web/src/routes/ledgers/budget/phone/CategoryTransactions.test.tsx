import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { formatLedgerDate } from '@/lib/dates';

import { missingRate } from '../../home/homeTestFixtures';
import { installBudgetHarness, LADDER, line, monthOf, renderBudget, row, serve, TRANSACTIONS } from './budgetPhoneTestKit';

// A category's transactions in the phone sheet: the desktop's one read and model, drawn as line rows.
// Every name and figure is synthetic.

installBudgetHarness();

async function openSheet(user: ReturnType<typeof userEvent.setup>, name: string): Promise<HTMLElement> {
    await user.click(await screen.findByRole('button', { name }));
    return screen.findByRole('dialog', { name });
}

describe('the lines', () => {
    it('prints date, payee and amount, with the memo on a second line', async () => {
        const stub = serve({
            transactions: () => ({ lines: [
                line('l1', { memo: 'Memo 1' }),
                line('l2', { payee: 'Payee 2', amount: 56.78, postedAt: '2026-12-20T00:00:00Z' }),
            ] }),
        });
        const user = userEvent.setup();
        renderBudget('phone');
        const sheet = await openSheet(user, 'Health');

        const first = (await within(sheet).findByText('Payee 1')).closest('li') as HTMLElement;
        expect(first).toHaveTextContent(formatLedgerDate('2026-12-23T00:00:00Z'));
        // The wire's amount is negated, as the desktop's list prints it.
        expect(within(first).getByText('-$12.34')).toBeInTheDocument();
        expect(within(first).getByText('Memo 1').tagName).toBe('P');
        const second = within(sheet).getByText('Payee 2').closest('li') as HTMLElement;
        expect(within(second).getByText('-$56.78')).toBeInTheDocument();
        expect(within(second).queryByText(/Memo/)).toBeNull();
        expect(within(sheet).getByText(/2 transactions this month\./)).toBeInTheDocument();
        expect(stub.callsTo('GET', TRANSACTIONS)).toHaveLength(1);
    });

    it('captions the list at 10px in capitals, as the editors\' captions are, and not at the notes\' 13px', async () => {
        serve({ transactions: () => ({ lines: [line('l1')] }) });
        const user = userEvent.setup();
        renderBudget('phone');
        const sheet = await openSheet(user, 'Health');

        const caption = await within(sheet).findByRole('heading', { name: 'Transactions' });
        expect(caption).toHaveClass('text-[0.625rem]', 'uppercase', 'tracking-wider', 'font-semibold');
        expect(caption.className).not.toContain('0.8125rem');
        // 4px above and below: the first row starts 4px under the caption, not flush with it.
        expect(caption).toHaveClass('py-1');
        expect(caption).not.toHaveClass('pt-2');
    });

    it('holds a line row at 44px with the date in a column of its own, so every payee starts at one x', async () => {
        serve({
            transactions: () => ({ lines: [
                line('l1', { memo: 'Memo 1' }),
                line('l2', { payee: 'Payee 2', amount: 56.78, postedAt: '2026-12-09T00:00:00Z' }),
            ] }),
        });
        const user = userEvent.setup();
        renderBudget('phone');
        const sheet = await openSheet(user, 'Health');

        for (const payee of ['Payee 1', 'Payee 2']) {
            const li = (await within(sheet).findByText(payee)).closest('li') as HTMLElement;
            // At least a thumb tall, the one line centred in it; a memo row grows by its second line.
            expect(li).toHaveClass('min-h-control-44px', 'flex', 'flex-col', 'justify-center', 'py-2');
            // A short date does not pull its payee left: the date holds its column's width.
            const date = within(li).getByText(formatLedgerDate(payee === 'Payee 1' ? '2026-12-23T00:00:00Z' : '2026-12-09T00:00:00Z'));
            expect(date).toHaveClass('min-w-fixed-96px', 'shrink-0');
        }
        // The memo sits flush under the line, as the board draws it.
        expect(within(sheet).getByText('Memo 1')).not.toHaveClass('mt-0.5');
    });

    it('reads once, for the category and the month shown, at 200 lines', async () => {
        const stub = serve({ transactions: () => ({ lines: [line('l1')] }) });
        const user = userEvent.setup();
        renderBudget('phone');
        const sheet = await openSheet(user, 'Health');
        await within(sheet).findByText('Payee 1');

        const calls = stub.callsTo('GET', TRANSACTIONS);
        expect(calls).toHaveLength(1);
        expect(calls[0]!.search.get('categoryId')).toBe('health');
        expect(calls[0]!.search.get('month')).toBe('2026-12');
        expect(calls[0]!.search.get('limit')).toBe('200');
    });

    it('names the sub-category a line landed in, for a row that has children, and only then', async () => {
        serve({
            transactions: (categoryId) => ({ lines: [line(`l-${categoryId}`, {
                counterpartyAccountId: 'groceries', counterpartyAccountName: 'Groceries',
            })] }),
        });
        const user = userEvent.setup();
        renderBudget('phone');
        const food = await openSheet(user, 'Food');
        expect(await within(food).findByText(/· Groceries/)).toBeInTheDocument();
        await user.click(within(food).getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

        const health = await openSheet(user, 'Health');

        await within(health).findByText('Payee 1');
        expect(within(health).queryByText(/· Groceries/)).toBeNull();
    });

    it('prints a line in its own currency, and says the figure above is converted', async () => {
        serve({
            transactions: () => ({ lines: [
                line('l1'),
                line('l2', { payee: 'Payee 2', currencyCode: 'EUR', amount: 5.55 }),
            ] }),
        });
        const user = userEvent.setup();
        renderBudget('phone');
        const sheet = await openSheet(user, 'Health');

        expect(await within(sheet).findByText('-€5.55')).toBeInTheDocument();
        expect(within(sheet).getByText(/The € lines are converted to USD at each one's date in the row's figure\./))
            .toBeInTheDocument();
    });

    it('says on a line whose day has no rate that it has none', async () => {
        const missing = missingRate('2026-12-20', 'EUR', 'USD');
        serve({
            month: monthOf(LADDER.map((r) => (r.categoryId === 'health'
                ? row('health', 'Health', { actual: null, rateUnavailable: [missing] }) : r))),
            transactions: () => ({ lines: [
                line('l2', { payee: 'Payee 2', currencyCode: 'EUR', amount: 5.55, postedAt: '2026-12-20T00:00:00Z' }),
            ] }),
        });
        const user = userEvent.setup();
        renderBudget('phone');
        const sheet = await openSheet(user, 'Health');

        expect(await within(sheet).findByText(/· no EUR to USD rate for this day/)).toBeInTheDocument();
    });

    it('says how many are shown when the category has more than the page holds', async () => {
        serve({ transactions: () => ({ lines: [line('l1'), line('l2', { payee: 'Payee 2' })], hasMore: true }) });
        const user = userEvent.setup();
        renderBudget('phone');
        const sheet = await openSheet(user, 'Health');

        expect(await within(sheet).findByText(/Showing the 2 most recent\./)).toBeInTheDocument();
    });
});

describe('the states', () => {
    it('reserves 160px while it loads, so the list does not grow under a thumb', async () => {
        const stub = serve({ transactions: () => ({ lines: [] }) });
        stub.on('GET', TRANSACTIONS, () => new Promise(() => {}));
        const user = userEvent.setup();
        renderBudget('phone');
        const sheet = await openSheet(user, 'Health');

        const loading = await within(sheet).findByText('Loading transactions…');
        expect(loading.className).toContain('h-fixed-160px');
    });

    it('says so when the read fails, and keeps the figures', async () => {
        const stub = serve();
        stub.on('GET', TRANSACTIONS, new Response('{}', { status: 500, headers: { 'Content-Type': 'application/problem+json' } }));
        const user = userEvent.setup();
        renderBudget('phone');
        const sheet = await openSheet(user, 'Health');

        const error = await within(sheet).findByText('Could not load transactions for this category.');
        expect(error.className).toContain('text-state-danger');
        expect(within(sheet).getByText('Spent').parentElement).toHaveTextContent('Spent$123.45');
    });

    it('says so when there are none, and offers no register link then', async () => {
        serve({ transactions: () => ({ lines: [] }) });
        const user = userEvent.setup();
        renderBudget('phone');
        const sheet = await openSheet(user, 'Health');

        expect(await within(sheet).findByText('No transactions this month.')).toBeInTheDocument();
        expect(within(sheet).queryByRole('link', { name: 'Open the register' })).toBeNull();
    });
});
