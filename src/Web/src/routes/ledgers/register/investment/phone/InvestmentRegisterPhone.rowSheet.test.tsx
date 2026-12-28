import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { POSITIONS, SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { formatSignedAmount, roundToMinorUnits } from '@/lib/money';

import {
    cards, currentStub, EURO, installPhoneRegisterHarness, leaf, renderAt, row, serve,
} from './phoneRegisterTestKit';

/** The row sheet wears the desktop's cues: its menu items are the register menu's (text only,
 *  faded when refused), and its header draws the row's action chip and Amount as the register's
 *  row does. */

installPhoneRegisterHarness();

const CURRENCIES = Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[];
const MATRIX = POSITIONS.flatMap((p) => CURRENCIES.map((c) => [`${p.name} in ${c}`, p, c] as const));

describe('the row sheet', () => {
    it('lists its items as text only, as the register\'s menu does', async () => {
        serve({ rows: [row({ headerId: 'hdr-1', origin: 'simplefin', needsReview: true })] });
        renderAt();
        const [card] = await cards();

        await userEvent.click(card!);

        const sheet = await screen.findByRole('dialog', { name: /^Actions for / });
        const accept = within(sheet).getByRole('button', { name: /^Accept/ });
        expect(accept.querySelector('svg')).toBeNull();
        for (const name of ['Edit', 'Duplicate', 'Delete']) {
            expect(within(sheet).getByRole('button', { name }).querySelector('svg')).toBeNull();
        }
    });

    it('fades a refused item as the register\'s menu does, and prints why', async () => {
        const unclassified = row({
            headerId: 'hdr-1', origin: 'simplefin', needsReview: true, investmentAction: null, derivedAction: null,
            postingRole: null, transferAccountId: null, transferAccountName: null, transferAccountType: null,
        });
        serve({ rows: [unclassified] });
        currentStub().on('GET', /\/transactions\/hdr-1\/legs$/, [
            unclassified,
            { ...unclassified, id: 'leg-unc', accountId: EURO, legIndex: 1 },
        ]);
        renderAt();
        const [card] = await cards();

        await userEvent.click(card!);

        const sheet = await screen.findByRole('dialog', { name: /^Actions for / });
        const accept = within(sheet).getByRole('button', { name: /^Accept/ });
        await waitFor(() => expect(accept).toHaveAttribute('aria-disabled', 'true'));
        expect(accept).toHaveClass('opacity-50', 'text-text');
        expect(accept).not.toHaveClass('text-text-muted');
        expect(accept).toHaveTextContent('Pick an action.');
        expect(within(sheet).getByRole('button', { name: 'Edit' })).not.toHaveClass('opacity-50');
    });

    it('shows the unset action chip in its header, as the register\'s row does', async () => {
        serve({
            rows: [row({
                investmentAction: null, derivedAction: null, ingestActionHint: null,
                securityId: null, securityTicker: null, securityName: null, quantity: null, unitPrice: null,
            })],
        });
        renderAt();
        const [card] = await cards();

        await userEvent.click(card!);

        const sheet = await screen.findByRole('dialog', { name: /^Actions for / });
        const chip = within(sheet).getByTitle('No action');
        expect(chip).toHaveTextContent('—');
        expect(chip).toHaveClass('bg-chip-neutral');
    });

    it.each(MATRIX)('draws a scheduled row\'s Amount subtle and italic, a debit red otherwise: %s', async (_, p, currency) => {
        const amount = -roundToMinorUnits(Number(p.quantity) * Number(p.buyPrice), currency);
        const text = formatSignedAmount(amount, currency);
        const figures = { amount, currencyCode: currency, balanceCurrencyCode: currency };
        serve({
            currency,
            rows: [
                row({ ...figures, payee: 'Past', postedAt: '2026-10-02T12:00:00Z' }),
                row({ ...figures, payee: 'Future', postedAt: '2999-01-01T12:00:00Z' }),
            ],
        });
        renderAt();
        const all = await cards();
        const open = async (payee: string) => {
            const card = all.find((c) => c.parentElement?.textContent?.includes(payee))!;
            await userEvent.click(card);
            const sheet = await screen.findByRole('dialog', { name: /^Actions for / });
            const figure = leaf(sheet, text);
            await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
            return figure;
        };

        const future = await open('Future');
        expect(future).toHaveClass('italic', 'text-text-subtle');
        expect(future).not.toHaveClass('text-state-danger');
        expect(future).not.toHaveClass('font-semibold');
        const past = await open('Past');
        expect(past).toHaveClass('text-state-danger');
        expect(past).not.toHaveClass('italic');
        expect(past).not.toHaveClass('font-semibold');
    });
});
