import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';

import { StatusBadge } from '@/components/ui/StatusBadge';
import { POSITIONS, SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { formatCurrency, formatSignedAmount, roundToMinorUnits } from '@/lib/money';
import type { RowStatus } from '../../shell/registerStatus';
import { bankReadOnlyBadgeFact } from '../../strategies/bankRowFacts';
import { ReadOnlyBadge } from '../../strategies/ReadOnlyBadge';

import { installBankPhoneHarness, leaf, renderAt, row, serve, settled } from './bankPhoneTestKit';

/**
 * A bank card wears the register row's cues: the same status badge, read-only badge, chip
 * and text weights and colours. Layout and sizes are the phone drawing's; each test here
 * holds one cue to the component or the classes the register's row uses.
 */

installBankPhoneHarness();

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

    it('is a 44px button for a row whose status cycles, and a picture for a scheduled or pending one', async () => {
        serve({
            rows: [
                row({ payee: 'Settled' }),
                row({ payee: 'Future', postedAt: '2999-01-01T12:00:00Z' }),
                row({ payee: 'Waiting', isPending: true, status: 'uncleared' }),
            ],
        });
        renderAt();
        const [settledCard, future, waiting] = await settled();

        const cycle = within(settledCard!).getByRole('button', { name: 'Cycle reconciliation status (currently cleared)' });
        expect(cycle).toHaveClass('size-control-44px');
        for (const card of [future!, waiting!]) {
            expect(within(card).queryByRole('button', { name: /^Cycle reconciliation status/ })).toBeNull();
        }
    });
});

describe('a card\'s read-only badge', () => {
    it.each([
        ['an investment event\'s cash leg', { isReadOnly: true, notesKind: 'eventCounterpartOne' as const }],
        ['a split line seen from its other side', { isReadOnly: true, notesKind: 'splitOpposite' as const }],
    ])('is the register\'s badge, in its words, for %s', async (_, over) => {
        serve({ rows: [row(over)] });
        renderAt();
        const [card] = await settled();

        const words = bankReadOnlyBadgeFact(over.notesKind, true);
        expect(words).not.toBeNull();
        const desktop = render(<ReadOnlyBadge words={words!} />).container.firstElementChild!;
        const badge = within(card!).getByText(words!.text);
        expect(badge.className).toBe(desktop.className);
        expect(badge).toHaveAttribute('title', words!.sentence);
    });
});

describe('a card\'s text', () => {
    it.each(MATRIX)('prints the Amount mono at normal weight and the Balance mono: %s', async (_, p, currency) => {
        const amount = -roundToMinorUnits(Number(p.quantity) * Number(p.buyPrice), currency);
        serve({
            currency,
            rows: [row({ amount, balanceAfter: 5000.5, currencyCode: currency, balanceCurrencyCode: currency })],
        });
        renderAt();
        const [card] = await settled();

        const amountEl = leaf(card!, formatSignedAmount(amount, currency));
        expect(amountEl).toHaveClass('font-mono', 'tabular-nums', 'text-state-danger');
        expect(amountEl).not.toHaveClass('font-semibold');
        const balance = leaf(card!, formatCurrency(5000.5, currency));
        expect(balance).toHaveClass('font-mono', 'text-text');
    });

    it('draws a credit in the text colour, not red', async () => {
        serve({ rows: [row({ amount: 123.45 })] });
        renderAt();
        const [card] = await settled();

        const amount = leaf(card!, formatSignedAmount(123.45, 'USD'));
        expect(amount).toHaveClass('text-text');
        expect(amount).not.toHaveClass('text-state-danger');
    });

    it('prints the payee medium and an empty payee as a subtle dash', async () => {
        serve({ rows: [row({ payee: 'Payee 2' }), row({ payee: null })] });
        renderAt();
        const [named, empty] = await settled();

        expect(within(named!).getByText('Payee 2')).toHaveClass('font-medium');
        const dash = within(empty!).getAllByText('—').find((el) => el.classList.contains('text-text-subtle'))!;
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

    it('draws a chip for the category, neutral for the ledger\'s system category', async () => {
        serve({
            rows: [row({
                counterpartyAccountId: '00000000-0000-0000-0000-000000000304', counterpartyAccountName: 'Uncategorized',
            })],
        });
        renderAt();
        const [card] = await settled();

        const chip = within(card!).getByText('Uncategorized').parentElement!;
        expect(chip).toHaveClass('bg-chip-neutral');
    });
});

describe('a card\'s state', () => {
    it('draws a scheduled row italic and subtle as a whole, with the Amount out of the red', async () => {
        serve({
            rows: [
                row({ payee: 'Past', amount: -10 }),
                row({ payee: 'Future', amount: -20, postedAt: '2999-01-01T12:00:00Z', memo: 'Planned' }),
            ],
        });
        renderAt();
        const [past, future] = await settled();

        expect(future).toHaveClass('italic', 'text-text-subtle');
        expect(future).toHaveAttribute('data-scheduled', 'true');
        expect(past).not.toHaveClass('italic');
        const amount = leaf(future!, formatSignedAmount(-20, 'USD'));
        expect(amount.closest('.italic')).toBe(future);
        expect(amount).not.toHaveClass('italic');
        expect(amount).not.toHaveClass('text-state-danger');
        expect(leaf(past!, formatSignedAmount(-10, 'USD'))).toHaveClass('text-state-danger');
    });

    // A box that cuts a long name (`truncate`) also cuts the slant of an italic last letter.
    it('keeps room after a scheduled row\'s cut payee, for the slant of its last letter', async () => {
        serve({ rows: [row({ payee: 'Scheduled purchase', postedAt: '2999-01-01T12:00:00Z' })] });
        renderAt();
        const [card] = await settled();

        expect(leaf(card!, 'Scheduled purchase')).toHaveClass('truncate', 'pr-0.5');
    });

    it('fades a hidden row subtle, as the register\'s row does', async () => {
        serve({ rows: [row({ payee: 'Hidden one', isHidden: true }), row({ payee: 'Shown one' })] });
        renderAt();
        const [hidden, shown] = await settled();

        expect(hidden).toHaveClass('text-text-subtle', 'opacity-60');
        expect(shown).not.toHaveClass('opacity-60');
    });

    it('rings a selected card with the register\'s selection ring and a row needing review with its warning fill', async () => {
        serve({ rows: [row({ payee: 'Review me', origin: 'simplefin', needsReview: true })] });
        renderAt();
        const [card] = await settled();

        expect(card).toHaveAttribute('data-needs-review', 'true');
        expect(card!.style.boxShadow).toContain('var(--color-state-warning');
        expect(within(card!).getByText('Needs review')).toHaveClass('text-state-warning');
        expect(screen.queryByRole('dialog')).toBeNull();
    });
});
