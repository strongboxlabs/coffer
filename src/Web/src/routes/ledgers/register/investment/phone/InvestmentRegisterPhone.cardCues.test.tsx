import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';

import { StatusBadge } from '@/components/ui/StatusBadge';
import { POSITIONS, SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { formatCurrency, formatPrice, formatShares, formatSignedAmount, roundToMinorUnits } from '@/lib/money';
import type { RowStatus } from '../../shell/registerStatus';
import { readOnlyBadgeFact } from '../../strategies/investmentRowFacts';
import { ReadOnlyBadge } from '../../strategies/ReadOnlyBadge';

import { installPhoneRegisterHarness, leaf, renderAt, row, serve, settled } from './phoneRegisterTestKit';

/**
 * A phone card wears the register row's cues: the same status badge, read-only badge, action
 * chip and text weights and colours. Layout and sizes are the phone drawing's; each test here
 * holds one cue to the component or the classes the register's row uses.
 */

installPhoneRegisterHarness();

const CURRENCIES = Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[];
const MATRIX = POSITIONS.flatMap((p) => CURRENCIES.map((c) => [`${p.name} in ${c}`, p, c] as const));

const classesOf = (el: Element) => Array.from(el.classList);

/** The classes the register's badge gives `status`, less the ones that size it. */
function desktopBadgeColour(status: RowStatus): { classes: string[]; mark: string } {
    const { container, unmount } = render(<StatusBadge status={status} />);
    const badge = container.firstElementChild as HTMLElement;
    const out = {
        classes: classesOf(badge).filter((c) => c !== 'size-icon-md' && !c.startsWith('text-[')),
        mark: badge.textContent ?? '',
    };
    unmount();
    return out;
}

describe('a card\'s status glyph', () => {
    const CASES: ReadonlyArray<readonly [RowStatus, string, Parameters<typeof row>[0]]> = [
        ['cleared', 'Cleared', {}],
        ['uncleared', 'Uncleared', { status: 'uncleared' }],
        ['reconciling', 'Reconciling', { status: 'reconciling' }],
        ['pending', 'Pending', { isPending: true, status: 'uncleared' }],
        ['scheduled', 'Scheduled', { postedAt: '2999-01-01T12:00:00Z' }],
    ];

    it.each(CASES)('is the register\'s badge for %s: same mark, same colours, same ring', async (status, name, over) => {
        const desktop = desktopBadgeColour(status);
        serve({ rows: [row(over)] });
        renderAt();
        const [card] = await settled();

        const glyph = within(card!).getByRole('img', { name });
        expect(glyph.textContent).toBe(desktop.mark);
        for (const c of desktop.classes) expect(glyph).toHaveClass(c);
        // Only the size is the phone's: a 26px glyph, not the register's 16px one.
        expect(glyph).toHaveClass('size-control-26px');
        expect(glyph).not.toHaveClass('size-icon-md');
    });

    it('rings an uncleared row with the register\'s 1px ring, not a heavier one', async () => {
        serve({ rows: [row({ status: 'uncleared' })] });
        renderAt();
        const [card] = await settled();

        const glyph = within(card!).getByRole('img', { name: 'Uncleared' });
        expect(glyph).toHaveClass('border', 'border-text-subtle');
        expect(glyph).not.toHaveClass('border-2');
    });
});

describe('a card\'s read-only badge', () => {
    it('is the register\'s badge, in its words', async () => {
        serve({ rows: [row({ isReadOnly: true, notesKind: 'eventCounterpartOne' })] });
        renderAt();
        const [card] = await settled();

        const words = readOnlyBadgeFact('eventCounterpartOne', true)!;
        const desktop = render(<ReadOnlyBadge words={words} />).container.firstElementChild!;
        const badge = within(card!).getByText(words.text);
        expect(badge.className).toBe(desktop.className);
        expect(badge).toHaveAttribute('title', words.sentence);
        expect(badge).toHaveClass('bg-accent-soft', 'text-accent', 'uppercase', 'tracking-wide');
        expect(badge).not.toHaveClass('border');
    });
});

describe('a card\'s text', () => {
    it.each(MATRIX)('prints the Amount at normal weight, the shares line and its subtitle in sans: %s', async (_, p, currency) => {
        const quantity = Number(p.quantity);
        const price = Number(p.buyPrice);
        const amount = -roundToMinorUnits(quantity * price, currency);
        serve({
            currency,
            rows: [row({
                quantity, unitPrice: price, amount, feeAmount: 4.95, currencyCode: currency, balanceCurrencyCode: currency,
            })],
        });
        renderAt();
        const [card] = await settled();

        const amountEl = leaf(card!, formatSignedAmount(amount, currency));
        expect(amountEl).toHaveClass('font-mono');
        expect(amountEl).not.toHaveClass('font-semibold');
        const shares = leaf(card!, `${formatShares(quantity)} sh @ ${formatPrice(price, currency)}`);
        expect(shares).not.toHaveClass('font-mono');
        expect(shares).toHaveClass('text-text-muted');
        expect(shares).not.toHaveClass('text-text');
        const fee = leaf(card!, `fee ${formatCurrency(4.95, currency)}`);
        expect(fee).not.toHaveClass('font-mono');
        expect(fee.closest('div')).toHaveClass('text-text-muted');
    });

    it('prints the payee medium and in the text colour, and an empty payee as a subtle dash', async () => {
        serve({ rows: [row({ payee: 'Broker trade' }), row({ payee: null })] });
        renderAt();
        const cardsDrawn = await settled();

        const named = within(cardsDrawn[0]!).getByText('Broker trade');
        expect(named).toHaveClass('font-medium');
        expect(named.parentElement).not.toHaveClass('text-text-muted');
        const dash = within(cardsDrawn[1]!).getByText('—', { selector: 'span.text-text-subtle' });
        expect(dash.parentElement).toHaveClass('font-medium');
    });

    it('prints the date in the text colour, mono', async () => {
        serve({ rows: [row({ postedAt: '2026-10-02T12:00:00Z' })] });
        renderAt();
        const [card] = await settled();

        const date = within(card!).getByText('Oct 2, 2026');
        expect(date).toHaveClass('font-mono', 'text-text');
        expect(date).not.toHaveClass('text-text-muted');
    });

    it('draws the action as the register\'s chip: a neutral chip reading "—" when none is set', async () => {
        serve({
            rows: [row({
                investmentAction: null, derivedAction: null, ingestActionHint: null,
                securityId: null, securityTicker: null, securityName: null, quantity: null, unitPrice: null,
            })],
        });
        renderAt();
        const [card] = await settled();

        const chip = within(card!).getByTitle('No action');
        expect(chip).toHaveTextContent('—');
        expect(chip).toHaveClass('bg-chip-neutral', 'font-sans');
        expect(screen.queryByRole('dialog')).toBeNull();
    });
});
