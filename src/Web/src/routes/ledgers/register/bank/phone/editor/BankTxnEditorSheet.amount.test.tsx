import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { POSITIONS, SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { roundToMinorUnits } from '@/lib/money';
import type { CreateTransactionRequest } from '@/lib/types';

import {
    CREATE, EUR_ID, FUEL_ID, GROCERIES_ID, LEG_ID, DERIVED, editMode, installBankHarness, mountEditor, newMode,
    rateOf, stubbed,
} from './bankEditorSheetFixtures';

/**
 * The bank phone sheet's Amount: the sign key (ADR-0134 D5), the second amount's caption following
 * it (ADR-0134 D5 and E5), the second amount stacked under Amount for a transfer between currencies
 * (ADR-0134 divergence 6), and the pre-edit running balance (ADR-0134 C13). The key holds the sign
 * and the box the size; the draft's one signed text is what is saved. Mocked at `fetch`. Every name
 * and figure is synthetic.
 */

installBankHarness();

const sheet = () => screen.getByRole('dialog', { name: /^(New|Edit) transaction$/ });
const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement;
const key = (sign: 'negative' | 'positive') => screen.getByRole('button', { name: `Amount sign: ${sign}` });

async function typeInto(name: string, text: string) {
    const input = field(name);
    await userEvent.clear(input);
    await userEvent.type(input, text);
}

async function pickCounterparty(name: RegExp) {
    await userEvent.click(within(sheet()).getByRole('button', { name: /^(Category|Account)/ }));
    const picker = await screen.findByRole('dialog', { name: /^(Category|Account)$/ });
    await userEvent.click(await within(picker).findByRole('button', { name }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /^(Category|Account)$/ })).not.toBeInTheDocument());
}

const RECEIVED = 'Amount received in Savings A, in EUR';
const SENT = 'Amount sent from Savings A, in EUR';

async function saved(): Promise<CreateTransactionRequest> {
    const before = stubbed().callsTo('POST', CREATE).length;
    const save = screen.getByRole('button', { name: 'Save' });
    await waitFor(() => expect(save).toBeEnabled());
    await userEvent.click(save);
    await waitFor(() => expect(stubbed().callsTo('POST', CREATE)).toHaveLength(before + 1));
    return stubbed().callsTo('POST', CREATE)[before]!.body as CreateTransactionRequest;
}

describe('the sign key (ADR-0134 D5)', () => {
    it('opens on the minus for a blank Amount, and a typed figure is money out', async () => {
        mountEditor('phone', 'USD', { mode: newMode() });
        await pickCounterparty(/^Groceries/);

        await typeInto('Amount', '5');

        expect(key('negative')).toBeInTheDocument();
        expect(field('Amount').value).toBe('5');
        expect((await saved()).postings[0]!.amount).toBe(-5);
    });

    it('flipped on a blank Amount, then 5 typed, is a credit of 5', async () => {
        mountEditor('phone', 'USD', { mode: newMode() });
        await pickCounterparty(/^Groceries/);

        await userEvent.click(key('negative'));
        expect(key('positive').textContent).toBe('+');
        await typeInto('Amount', '5');

        expect(key('positive')).toBeInTheDocument();
        expect(field('Amount').value).toBe('5');
        expect(field('Amount')).not.toHaveClass('text-state-danger');
        expect((await saved()).postings[0]!.amount).toBe(5);
    });

    it('flipped on a typed figure rewrites its sign and its colour', async () => {
        mountEditor('phone', 'USD', { mode: newMode() });
        await typeInto('Amount', '40');
        expect(field('Amount')).toHaveClass('text-state-danger');

        await userEvent.click(key('negative'));

        expect(key('positive')).toBeInTheDocument();
        expect(field('Amount').value).toBe('40.00');
        expect(field('Amount')).not.toHaveClass('text-state-danger');

        await userEvent.click(key('positive'));

        expect(key('negative')).toBeInTheDocument();
        expect(field('Amount')).toHaveClass('text-state-danger');
    });

    it('ignores a typed minus: the key owns the sign', async () => {
        mountEditor('phone', 'USD', { mode: newMode() });
        await userEvent.click(key('negative'));

        await typeInto('Amount', '-7');

        expect(field('Amount').value).toBe('7');
        expect(key('positive')).toBeInTheDocument();
    });

    it('keeps the sign last chosen when the figure is cleared, and a zero is not red', async () => {
        mountEditor('phone', 'USD', { mode: newMode() });
        await userEvent.click(key('negative'));
        await typeInto('Amount', '9');
        await userEvent.clear(field('Amount'));

        expect(key('positive')).toBeInTheDocument();

        await userEvent.click(key('positive'));
        await typeInto('Amount', '0');

        expect(key('negative')).toBeInTheDocument();
        expect(field('Amount')).not.toHaveClass('text-state-danger');
    });

    it('shows a stored debit as its size under the minus, in red, and a stored credit under the plus', () => {
        mountEditor('phone', 'USD', { mode: editMode() });

        expect(key('negative')).toBeInTheDocument();
        expect(field('Amount').value).toBe('1800.00');
        expect(field('Amount')).toHaveClass('text-state-danger');
    });

    it('is named for its field, so a split line\'s key and the header\'s never share a name', () => {
        mountEditor('phone', 'USD', { mode: newMode() });

        expect(screen.getAllByRole('button', { name: /sign:/ })).toHaveLength(1);
    });
});

describe('the Amount over the boundary matrix (standards 5.2.1)', () => {
    const CURRENCIES = Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[];
    const MATRIX = POSITIONS.flatMap((p) => CURRENCIES.map((c) => [`${p.name} in ${c}`, p, c] as const));
    // Worked out by hand: qty x price at the currency's places, as the box prints it (no grouping).
    const BOX: Record<string, string> = {
        'typical/JPY': '1800', 'typical/USD': '1800.00', 'typical/KWD': '1800.000',
        'large-fractional/JPY': '1000000', 'large-fractional/USD': '999999.99', 'large-fractional/KWD': '999999.991',
    };

    it.each(MATRIX)('shows a stored debit as its size at the currency\'s places, in red, under the minus: %s', (_, p, currency) => {
        const amount = roundToMinorUnits(Number(p.quantity) * Number(p.buyPrice), currency);
        mountEditor('phone', currency, {
            mode: editMode({
                postings: [{
                    legId: LEG_ID, counterpartyAccountId: GROCERIES_ID, counterpartyAccountName: 'Groceries',
                    amount: -amount, legMemo: null, legTags: [],
                }],
            }),
        });

        expect(field('Amount').value).toBe(BOX[`${p.name}/${currency}`]);
        expect(field('Amount')).toHaveClass('text-state-danger');
        expect(key('negative')).toBeInTheDocument();
    });

    it.each(MATRIX)('saves what is typed at the currency\'s places: %s', async (_, p, currency) => {
        const amount = roundToMinorUnits(Number(p.quantity) * Number(p.buyPrice), currency);
        mountEditor('phone', currency, { mode: newMode() });
        await pickCounterparty(/^Groceries/);

        await typeInto('Amount', BOX[`${p.name}/${currency}`]!);

        expect(field('Amount').value).toBe(BOX[`${p.name}/${currency}`]);
        expect((await saved()).postings[0]!.amount).toBe(-amount);
    });

    it.each(CURRENCIES)('rounds a figure typed past the currency\'s places when the box is left: %s', async (currency) => {
        mountEditor('phone', currency, { mode: newMode() });

        await typeInto('Amount', '1.23456');
        await userEvent.tab();

        expect(field('Amount').value).toBe(roundToMinorUnits(1.23456, currency).toFixed(SHAPE_CURRENCIES[currency]));
    });
});

describe('a transfer between currencies', () => {
    it('stacks Received under Amount, with the rate line, and prefills it at the derived rate', async () => {
        mountEditor('phone', 'USD', { mode: newMode() });
        await pickCounterparty(/^Savings A/);

        await typeInto('Amount', '100');

        await waitFor(() => expect(field(RECEIVED).value).toBe('90.00'));
        expect(within(sheet()).getByText('Received')).toBeInTheDocument();
        expect(field(RECEIVED)).toHaveAccessibleDescription(/0\.9/);
        // Stacked, not beside: its own row, after Amount's and before Memo's.
        const labels = Array.from(sheet().querySelectorAll('label')).map((l) => l.firstChild?.textContent ?? '');
        expect(labels.indexOf('Received')).toBe(labels.indexOf('Amount') + 1);
        expect(labels.indexOf('Memo')).toBe(labels.indexOf('Received') + 1);
    });

    it('says Sent when the key is on the plus, and Received on the minus, on a blank Amount too (ADR-0134 D5)', async () => {
        mountEditor('phone', 'USD', { mode: newMode() });
        await pickCounterparty(/^Savings A/);

        expect(await screen.findByLabelText(RECEIVED)).toBeInTheDocument();

        await userEvent.click(key('negative'));

        expect(await screen.findByLabelText(SENT)).toBeInTheDocument();
        expect(within(sheet()).getByText('Sent')).toBeInTheDocument();
        expect(screen.queryByLabelText(RECEIVED)).not.toBeInTheDocument();

        await typeInto('Amount', '5');

        expect(screen.getByLabelText(SENT)).toBeInTheDocument();
    });

    it('treats a zero as blank for the caption: "-0" is neither a sign nor red', async () => {
        mountEditor('phone', 'USD', { mode: newMode() });
        await pickCounterparty(/^Savings A/);
        await userEvent.click(key('negative'));

        await typeInto('Amount', '0');

        expect(screen.getByLabelText(SENT)).toBeInTheDocument();
        expect(key('positive')).toBeInTheDocument();
    });

    it('sends both figures, the second opposite to the first', async () => {
        mountEditor('phone', 'USD', { mode: newMode() });
        await pickCounterparty(/^Savings A/);
        await typeInto('Amount', '100');
        await waitFor(() => expect(field(RECEIVED).value).toBe('90.00'));

        const body = await saved();

        expect(body.postings[0]).toMatchObject({ counterpartyAccountId: EUR_ID, amount: -100, counterpartyAmount: 90 });
    });

    it('takes the second amount typed, and the key flip moves it to the other side', async () => {
        mountEditor('phone', 'USD', { mode: newMode() });
        await pickCounterparty(/^Savings A/);
        await typeInto('Amount', '100');
        await typeInto(RECEIVED, '88');

        await userEvent.click(key('negative'));

        const body = await saved();
        expect(body.postings[0]).toMatchObject({ amount: 100, counterpartyAmount: -88 });
    });

    it('drops the second amount when the counterparty is changed to a category', async () => {
        mountEditor('phone', 'USD', { mode: newMode() });
        await pickCounterparty(/^Savings A/);
        await typeInto('Amount', '100');
        await waitFor(() => expect(field(RECEIVED).value).toBe('90.00'));

        await pickCounterparty(/^Groceries/);

        expect(screen.queryByLabelText(RECEIVED)).not.toBeInTheDocument();
        const body = await saved();
        expect(body.postings[0]).toMatchObject({ counterpartyAccountId: GROCERIES_ID, amount: -100 });
        expect(body.postings[0]).not.toHaveProperty('counterpartyAmount');
    });

    it('holds Save off while the second amount is blank, and says so in the footer', async () => {
        stubbed().on('GET', DERIVED, () => ({
            fromCurrency: 'USD', toCurrency: 'EUR', date: '2026-12-24', reportingCurrency: 'USD', rate: null,
            rateDate: null, legs: [], converted: null, rateUnavailable: [],
        }));
        mountEditor('phone', 'USD', { mode: newMode() });
        await pickCounterparty(/^Savings A/);
        await typeInto('Amount', '100');

        const reasons = screen.getByRole('list', { name: 'Why this cannot be saved' });
        expect(within(reasons).getByText('Enter the amount in EUR that arrived in Savings A.')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    });

    it('shows no pre-edit balance while a second amount shows, as the desktop puts the second amount in its place', () => {
        mountEditor('phone', 'USD', {
            preEditBalance: true,
            mode: editMode({
                postings: [{
                    legId: LEG_ID, counterpartyAccountId: EUR_ID, counterpartyAccountName: 'Savings A',
                    amount: -100, legMemo: null, legTags: [], counterpartyAmount: 90,
                }],
            }),
        });

        expect(screen.getByLabelText(RECEIVED)).toBeInTheDocument();
        expect(screen.queryByText('Pre-edit running balance')).not.toBeInTheDocument();
    });

    it('seeds a stored pair as stored and never refills it', async () => {
        stubbed().on('GET', DERIVED, rateOf(0.5));
        mountEditor('phone', 'USD', {
            mode: editMode({
                postings: [{
                    legId: LEG_ID, counterpartyAccountId: EUR_ID, counterpartyAccountName: 'Savings A',
                    amount: -100, legMemo: null, legTags: [], counterpartyAmount: 91.23,
                }],
            }),
        });

        await new Promise((resolve) => setTimeout(resolve, 50));

        expect(field(RECEIVED).value).toBe('91.23');
    });
});

describe('the pre-edit running balance (ADR-0134 C13)', () => {
    it('is printed under Amount for an edit the host asks it for', () => {
        mountEditor('phone', 'USD', { mode: editMode(), preEditBalance: true });

        const line = within(sheet()).getByText('Pre-edit running balance').closest('p')!;
        expect(line.textContent?.replace(/\u00a0/g, ' ')).toContain('$100.00');
        // Under Amount, before Memo.
        const labels = Array.from(sheet().querySelectorAll('label, p')).map((n) => n.textContent ?? '');
        expect(labels.findIndex((t) => t.startsWith('Pre-edit'))).toBeGreaterThan(labels.findIndex((t) => t.startsWith('Amount')));
    });

    it('is not printed when the host does not ask for it', () => {
        mountEditor('phone', 'USD', { mode: editMode() });

        expect(screen.getByRole('dialog', { name: /^(New|Edit) transaction$/ })).toBeInTheDocument();
        expect(screen.queryByText('Pre-edit running balance')).not.toBeInTheDocument();
    });

    it('is not printed for a new transaction', () => {
        mountEditor('phone', 'USD', { mode: newMode(), preEditBalance: true });

        expect(screen.getByRole('dialog', { name: /^(New|Edit) transaction$/ })).toBeInTheDocument();
        expect(screen.queryByText('Pre-edit running balance')).not.toBeInTheDocument();
    });

    it('is not printed when there is no figure and no rate to name', () => {
        mountEditor('phone', 'USD', { mode: editMode({ balanceAfter: null }), preEditBalance: true });

        expect(screen.getByRole('dialog', { name: /^(New|Edit) transaction$/ })).toBeInTheDocument();
        expect(screen.queryByText('Pre-edit running balance')).not.toBeInTheDocument();
    });

    it('is the "no rate" button when it needs a rate the ledger lacks, and the button opens the sheet naming it', async () => {
        mountEditor('phone', 'USD', {
            preEditBalance: true,
            mode: editMode({
                balanceAfter: null,
                balanceRateUnavailable: [{ fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-12-03', reason: 'rate_unavailable' }],
            }),
        });

        await userEvent.click(within(sheet()).getByRole('button', { name: 'no rate' }));

        const noRate = await screen.findByRole('dialog', { name: 'No rate' });
        expect(noRate).toHaveTextContent(/EUR/);
        expect(noRate).toHaveTextContent(/USD/);
        expect(noRate).toHaveTextContent(/2026-12-03|Dec/);
    });

    it('is printed under the sum on a split', () => {
        mountEditor('phone', 'USD', {
            preEditBalance: true,
            mode: editMode({
                postings: [
                    { legId: 'leg-a', counterpartyAccountId: GROCERIES_ID, counterpartyAccountName: 'Groceries', amount: -10, legMemo: null, legTags: [] },
                    { legId: 'leg-b', counterpartyAccountId: FUEL_ID, counterpartyAccountName: 'Fuel', amount: -20, legMemo: null, legTags: [] },
                ],
            }),
        });

        expect(within(sheet()).getByText('Pre-edit running balance')).toBeInTheDocument();
    });
});
