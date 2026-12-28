import { createRef, type ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import {
    LARGE_FRACTIONAL, TYPICAL, type BoundaryPosition, type ShapeCurrency,
} from '@/lib/boundaryTestFixtures';

import { bankSummary } from '../../../../bank-edit/bankSummary';
import { foldSummary, investmentSummary } from '../../../../investment-edit/investmentSummary';
import { EditorFooter, type EditorReason, type EditorSummary } from './EditorFooter';

/**
 * The phone editors' footer, drawn from the neutral summary and the reasons as items. The
 * investment editor's and the bank editor's own summaries are fed to it as they are, so what
 * each prints is held here at the figure they would print. Every name and figure is synthetic.
 */

const reasonsList = () => screen.getByRole('list', { name: 'Why this cannot be saved' });

function mount(over: Partial<ComponentProps<typeof EditorFooter>> = {}) {
    const onSave = vi.fn();
    const onCancel = vi.fn();
    render(
        <EditorFooter
            reasons={[]}
            summary={null}
            saveError={null}
            onCancel={onCancel}
            onSave={onSave}
            saveRef={createRef<HTMLButtonElement>()}
            saveLabel="Save"
            savingLabel="Saving…"
            saveBlocked={false}
            pending={false}
            submittingNow={false}
            {...over}
        />,
    );
    return { onSave, onCancel };
}

const SUMMARY: EditorSummary = {
    headline: 'Payee 1', detail: 'Food/Groceries', figureLabel: 'Amount', figure: '-123.45', figureTone: 'danger',
};

describe('the summary row', () => {
    it('prints the headline over the detail, and the caption over the figure', () => {
        mount({ summary: SUMMARY });

        expect(screen.getByText('Payee 1')).toBeInTheDocument();
        expect(screen.getByText('Food/Groceries')).toBeInTheDocument();
        expect(screen.getByText('Amount')).toBeInTheDocument();
        expect(screen.getByText('-123.45')).toHaveClass('font-mono');
    });

    it('leaves the detail out when it is empty', () => {
        mount({ summary: { ...SUMMARY, detail: '' } });

        // Anchored on the headline being drawn.
        const headline = screen.getByText('Payee 1');
        expect(headline.parentElement!.querySelectorAll('p')).toHaveLength(1);
    });

    it.each<[string, EditorSummary['figureTone'], string]>([
        ['danger', 'danger', 'text-state-danger'],
        ['default', 'default', 'text-text'],
        ['no tone', undefined, 'text-text'],
        ['muted', 'muted', 'text-text-muted'],
    ])('colours the figure for %s', (_name, figureTone, cls) => {
        mount({ summary: { ...SUMMARY, figureTone } });

        const figure = screen.getByText('-123.45');
        expect(figure).toHaveClass(cls);
        if (figureTone !== 'danger') expect(figure).not.toHaveClass('text-state-danger');
    });

    it('prints a dash while there is no figure', () => {
        mount({ summary: { ...SUMMARY, figure: null } });

        expect(screen.getByText('—')).toHaveClass('font-mono');
    });

    it('prints a marker in the figure\'s place, as across currencies', () => {
        mount({ summary: { ...SUMMARY, figure: 'mixed', figureTone: 'muted' } });

        expect(screen.getByText('mixed')).toHaveClass('font-mono', 'text-text-muted');
    });

    it('takes the caption a transfer of shares gives it', () => {
        mount({ summary: { ...SUMMARY, figureLabel: 'Total basis carried' } });

        expect(screen.getByText('Total basis carried')).toBeInTheDocument();
    });
});

/** The figure a position comes to in a currency, as the summaries print it: money out. */
const SHAPES: ReadonlyArray<[string, ShapeCurrency, BoundaryPosition]> = (
    [TYPICAL, LARGE_FRACTIONAL] as const
).flatMap((p) => (['JPY', 'USD', 'KWD'] as const).map((c): [string, ShapeCurrency, BoundaryPosition] => [p.name, c, p]));

describe('the summaries the editors build', () => {
    const paths: Record<string, string> = { 'cat-1': 'Food/Groceries' };

    it.each(SHAPES)('prints the bank editor\'s signed figure as it comes: %s in %s, money out and in', (_name, currency, position) => {
        // The figure is an inexact float product on purpose: quantity times price, in doubles.
        const size = Number(position.quantity) * Number(position.buyPrice);
        for (const amount of [-size, size]) {
            const summary = bankSummary({
                payee: 'Payee 1',
                postings: [{ counterpartyId: 'cat-1', amount: String(amount) }],
                total: { amount, currency },
                counterpartyKind: 'category',
                pathOf: (id) => paths[id] ?? null,
                fold: null,
            });
            const { unmount } = render(
                <EditorFooter
                    reasons={[]} summary={summary} saveError={null} onCancel={() => {}} onSave={() => {}}
                    saveRef={createRef<HTMLButtonElement>()} saveLabel="Save" savingLabel="Saving…"
                    saveBlocked={false} pending={false} submittingNow={false}
                />,
            );

            expect(summary.figure).not.toBeNull();
            const figure = screen.getByText(summary.figure!);
            expect(figure).toHaveClass(amount < 0 ? 'text-state-danger' : 'text-text');
            expect(figure.textContent!.startsWith('-')).toBe(amount < 0);
            unmount();
        }
    });

    it('prints a series\' figure muted, never red, even for money out', () => {
        const summary = bankSummary({
            payee: 'Payee 1',
            postings: [{ counterpartyId: 'cat-1', amount: '-123.45' }],
            total: { amount: -123.45, currency: 'USD' },
            counterpartyKind: 'category',
            pathOf: (id) => paths[id] ?? null,
            fold: null,
            muted: true,
        });
        mount({ summary });

        const figure = screen.getByText('-123.45');
        expect(figure).toHaveClass('text-text-muted');
        expect(figure).not.toHaveClass('text-state-danger');
    });

    it('prints the investment editor\'s summary as it always did: plain figure, no tone given', () => {
        const summary = investmentSummary(
            {
                brokerageAccountId: 'b', postedAt: '2026-05-03', transactedAt: '', action: 'buy', payee: '',
                memo: '', checkNumber: '', securityId: 'sec-1', shares: 10, price: 180, amount: 1800,
                categoryAccountId: null, transferAccountId: null, feeAccountId: null, feeAmount: null, tags: [],
            },
            {
                currency: 'USD', securityLabel: () => 'FNDA', accountPath: () => null, transferSide: null,
                basisCarried: null,
            },
        );
        expect(summary).not.toBeNull();
        mount({ summary });

        expect(screen.getByText('Buy · FNDA')).toBeInTheDocument();
        expect(screen.getByText('10 sh @ $180.00')).toBeInTheDocument();
        expect(screen.getByText('$1,800.00')).toHaveClass('text-text');
    });

    it('prints the fold summary of a merge candidate the same way', () => {
        const summary = foldSummary({
            dateLabel: '2026-12-20', actionLabel: 'Buy', payeeLabel: 'Payee 2', counterparty: null,
            ticker: 'FNDA', sharesLabel: '1 sh', amountLabel: '$12.34', title: 'Tap again to cancel.',
        });
        mount({ summary, folding: true, saveLabel: 'Fold into selected →' });

        expect(screen.getByText('Fold into 2026-12-20')).toBeInTheDocument();
        expect(screen.getByText('$12.34')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Fold into selected →' })).toBeInTheDocument();
    });
});

describe('the reasons', () => {
    const reasons = (n: number): string[] => Array.from({ length: n }, (_, i) => `Posting ${i + 1}: amount is required.`);

    it('prints nothing for none', () => {
        mount({ summary: SUMMARY });

        // Anchored on the summary being drawn.
        expect(screen.getByText('Payee 1')).toBeInTheDocument();
        expect(screen.queryByRole('list', { name: 'Why this cannot be saved' })).not.toBeInTheDocument();
    });

    it('prints plain sentences as text in the 13px error note, none of them a button', () => {
        mount({ reasons: reasons(2) });

        const items = within(reasonsList()).getAllByRole('listitem');
        expect(items.map((li) => li.textContent)).toEqual(reasons(2));
        for (const li of items) expect(li).toHaveClass('text-state-danger', 'text-[0.8125rem]');
        expect(within(reasonsList()).queryAllByRole('button')).toHaveLength(0);
    });

    it('prints three, then counts the rest', () => {
        mount({ reasons: reasons(5) });

        expect(within(reasonsList()).getAllByRole('listitem').map((li) => li.textContent))
            .toEqual([...reasons(3), 'and 2 more']);
    });

    it('draws a reason that points at a line as a button, and the press goes there', async () => {
        const open = vi.fn();
        const items: EditorReason[] = [
            { text: 'Date is required.' },
            { text: 'Posting 2: pick a counterparty.', onSelect: open },
        ];
        mount({ reasons: items });

        await userEvent.click(within(reasonsList()).getByRole('button', { name: 'Posting 2: pick a counterparty.' }));

        expect(open).toHaveBeenCalledTimes(1);
        // The unkeyed one stays text, with the same colour as the keyed one's button.
        expect(within(reasonsList()).getAllByRole('button')).toHaveLength(1);
        expect(within(reasonsList()).getByText('Date is required.').closest('li')).toHaveClass('text-state-danger');
        expect(within(reasonsList()).getByRole('button', { name: 'Posting 2: pick a counterparty.' })).toHaveClass('text-state-danger');
        // The press target is the touch height, not the 13px line (every phone button is at least 44px).
        expect(within(reasonsList()).getByRole('button', { name: 'Posting 2: pick a counterparty.' })).toHaveClass('min-h-control-44px');
    });

    it('never makes "and N more" a button, though the reason after the cap is keyed', () => {
        const items: EditorReason[] = Array.from({ length: 5 }, (_, i) => ({
            text: `Posting ${i + 1}: amount is required.`, onSelect: () => {},
        }));
        mount({ reasons: items });

        const list = reasonsList();
        expect(within(list).getAllByRole('button')).toHaveLength(3);
        expect(within(list).getByText('and 2 more').closest('button')).toBeNull();
    });

    it('refuses a press on a keyed reason while a request is in flight', async () => {
        const open = vi.fn();
        mount({ reasons: [{ text: 'Posting 1: amount is required.', onSelect: open }], pending: true });

        const reason = within(reasonsList()).getByRole('button', { name: 'Posting 1: amount is required.' });
        await userEvent.click(reason);

        expect(open).not.toHaveBeenCalled();
        expect(reason).toHaveAttribute('aria-disabled', 'true');
    });

    it('takes the hook\'s plain strings and the items in one list', () => {
        mount({ reasons: ['Date is required.', { text: 'Posting 1: amount is required.', onSelect: () => {} }] });

        expect(within(reasonsList()).getAllByRole('listitem')).toHaveLength(2);
        expect(within(reasonsList()).getAllByRole('button')).toHaveLength(1);
    });
});

describe('the buttons and the refusal line', () => {
    it('presses Save and Cancel, and holds Save off for a blocked draft', async () => {
        const { onSave, onCancel } = mount({ saveBlocked: true });

        expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
        await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(onCancel).toHaveBeenCalledTimes(1);
        expect(onSave).not.toHaveBeenCalled();
    });

    it('prints the server\'s refusal as an alert under the summary', () => {
        mount({ summary: SUMMARY, saveError: 'The end date must be on or after the start date.' });

        expect(screen.getByRole('alert')).toHaveTextContent('The end date must be on or after the start date.');
    });

    it('draws a host\'s leading action above the buttons', () => {
        mount({ leading: <button type="button">Skip this occurrence</button> });

        expect(screen.getByRole('button', { name: 'Skip this occurrence' })).toBeInTheDocument();
    });
});
