import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { POSITIONS, SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { formatCurrency, roundToMinorUnits } from '@/lib/money';
import type { InvestmentRow } from '@/lib/types';

import {
    cards, EURO, installPhoneRegisterHarness, renderAt, row, serve,
} from './phoneRegisterTestKit';

/**
 * A transfer between currencies on the phone: the row's sheet says which way the other leg
 * moved and prints its figure in that leg's own currency.
 */

installPhoneRegisterHarness();

const CURRENCIES = Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[];
const MATRIX = POSITIONS.flatMap((p) => CURRENCIES.map((c) => [`${p.name} in ${c}`, p, c] as const));

const transferRow = (over: Partial<InvestmentRow>) => row({
    headerId: 'hdr-xfr', investmentAction: 'transfer', derivedAction: 'transfer', securityId: null,
    securityTicker: null, securityName: null, quantity: null, unitPrice: null, postingRole: null,
    transferAccountId: EURO, transferAccountName: 'Euro Savings', transferAccountType: 'bank',
    transferCurrencyCode: 'EUR', ...over,
});

describe('the transfer\'s row sheet', () => {
    it.each(MATRIX)('says which way the other leg moved and its figure at its currency\'s places: %s', async (_, p, other) => {
        // A transfer between currencies: this side receives, the other side sent.
        const sent = -roundToMinorUnits(Number(p.quantity) * Number(p.buyPrice), other);
        serve({ rows: [transferRow({ amount: 2000, transferAmount: sent, transferCurrencyCode: other })] });
        renderAt();
        const [card] = await cards();

        await userEvent.click(card!);

        const sheet = await screen.findByRole('dialog', { name: /^Actions for / });
        const line = within(sheet).getByText(/^Sent from Euro Savings/);
        expect(line.textContent).toBe(`Sent from Euro Savings · ${formatCurrency(sent, other)}`);
        expect(line.querySelector('.font-mono')?.textContent).toBe(formatCurrency(sent, other));
    });

    it('says Received in when the other leg gained', async () => {
        serve({ rows: [transferRow({ amount: -2000, transferAmount: 1840, transferCurrencyCode: 'EUR' })] });
        renderAt();
        const [card] = await cards();

        await userEvent.click(card!);

        const sheet = await screen.findByRole('dialog', { name: /^Actions for / });
        expect(within(sheet).getByText(/^Received in Euro Savings/).textContent)
            .toBe(`Received in Euro Savings · ${formatCurrency(1840, 'EUR')}`);
    });

    it('prints no line for a transfer that mirrors in one currency', async () => {
        serve({ rows: [transferRow({ amount: 2000, transferAmount: null, transferCurrencyCode: null })] });
        renderAt();
        const [card] = await cards();

        await userEvent.click(card!);

        const sheet = await screen.findByRole('dialog', { name: /^Actions for / });
        // The sheet is open (it offers Edit) and says nothing of an other leg.
        expect(within(sheet).getByRole('button', { name: 'Edit' })).toBeInTheDocument();
        expect(within(sheet).queryByText(/^(Sent from|Received in)/)).toBeNull();
    });
});
