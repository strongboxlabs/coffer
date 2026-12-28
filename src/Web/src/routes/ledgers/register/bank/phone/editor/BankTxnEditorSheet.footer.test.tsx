import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { LARGE_FRACTIONAL, TYPICAL, type ShapeCurrency } from '@/lib/boundaryTestFixtures';

import {
    CANDIDATE, CANDIDATE_ID, EUR_ID, FUEL_ID, GROCERIES_ID, MERGE, PATCH, SOURCE_ID, editMode, installBankHarness,
    mountEditor, newMode, splitSeed, stubbed,
} from './bankEditorSheetFixtures';

/**
 * The bank phone sheet's footer summary and its notes: the figure (red for money out, plain for in,
 * muted never here, "mixed" across currencies, a dash with none), the boundary matrix's amounts at
 * each currency's places, the merge cards and the fold's footer, and the inherited memo and tags.
 * Mocked at `fetch`. Every name and figure is synthetic.
 */

installBankHarness();

const sheet = () => screen.getByRole('dialog', { name: /^(New|Edit) transaction$/ });
const plain = (s: string | null | undefined) => s?.replace(/\u00a0/g, ' ').replace(/\u2212/g, '-') ?? '';
const footer = () => screen.getByRole('button', { name: /^(Save|Accept|Post|Fold into selected →|Merge & Accept)$/ })
    .closest('[class*="border-t"]') as HTMLElement;

// Each position's amount at the currency's places (written out, not computed by the code under test).
const MATRIX: ReadonlyArray<[string, ShapeCurrency, number, string]> = [
    [TYPICAL.name, 'JPY', -1800, '-1,800'],
    [TYPICAL.name, 'USD', -1800, '-1,800.00'],
    [TYPICAL.name, 'KWD', -1800, '-1,800.000'],
    [LARGE_FRACTIONAL.name, 'JPY', -1000000, '-1,000,000'],
    [LARGE_FRACTIONAL.name, 'USD', -999999.99, '-999,999.99'],
    [LARGE_FRACTIONAL.name, 'KWD', -999999.991, '-999,999.991'],
];

describe('the summary figure', () => {
    it.each(MATRIX)('%s position in %s: the stored figure at the currency\'s places, red, with no symbol', (_n, currency, amount, text) => {
        mountEditor('phone', currency, {
            mode: editMode({
                postings: [{ legId: 'leg-1', counterpartyAccountId: GROCERIES_ID, counterpartyAccountName: 'Groceries', amount, legMemo: null, legTags: [] }],
                balanceCurrencyCode: currency,
            }),
        });

        const figure = within(footer()).getByText(text);
        expect(figure).toHaveClass('text-state-danger');
        expect(footer().textContent).not.toMatch(/[$¥]|KWD/);
        expect(within(footer()).getByText('Amount')).toBeInTheDocument();
    });

    it('prints a credit plain', () => {
        mountEditor('phone', 'USD', {
            mode: editMode({
                postings: [{ legId: 'leg-1', counterpartyAccountId: GROCERIES_ID, counterpartyAccountName: 'Groceries', amount: 12.5, legMemo: null, legTags: [] }],
            }),
        });

        expect(within(footer()).getByText('12.50')).not.toHaveClass('text-state-danger');
    });

    it('prints a dash while no amount is typed', () => {
        mountEditor('phone', 'USD', { mode: newMode() });

        expect(within(footer()).getByText('—')).toBeInTheDocument();
    });

    it('rounds a figure typed finer than the currency at the currency\'s places in the footer\'s sum: 12.345 USD, 1234.5 JPY, 1.2345 KWD', async () => {
        const cases: ReadonlyArray<[ShapeCurrency, string, string]> = [
            ['USD', '12.345', '12.35'], ['JPY', '1234.5', '1,235'], ['KWD', '1.2345', '1.235'],
        ];
        for (const [currency, typed, shown] of cases) {
            const { unmount } = mountEditor('phone', currency, { mode: newMode() });
            const amount = screen.getByLabelText('Amount');
            await userEvent.type(amount, typed);
            await userEvent.tab();

            await waitFor(() => expect(within(footer()).getByText(`-${shown}`)).toBeInTheDocument());
            unmount();
        }
    });

    it('is the exact sum of a split\'s lines, not a float sum', () => {
        mountEditor('phone', 'USD', {
            mode: editMode({
                postings: splitSeed([
                    { counterparty: GROCERIES_ID, amount: -0.1 }, { counterparty: FUEL_ID, amount: -0.2 },
                ]),
            }),
        });

        expect(within(footer()).getByText('-0.30')).toBeInTheDocument();
        expect(within(footer()).getByText('2 splits')).toBeInTheDocument();
    });

    it('says "mixed" for a category\'s register paid from two currencies, in place of a figure', () => {
        mountEditor('phone', 'USD', {
            mode: editMode({
                sourceAccountId: GROCERIES_ID,
                postings: splitSeed([{ counterparty: SOURCE_ID, amount: -10 }, { counterparty: EUR_ID, amount: -20 }]),
            }),
        });

        expect(within(footer()).getByText(/mixed/i)).toBeInTheDocument();
        expect(footer().textContent).not.toMatch(/-30/);
    });

    it('names the payee and the category path, and "No payee" without one', () => {
        mountEditor('phone', 'USD', { mode: editMode({ payee: null }) });

        expect(footer().textContent).toContain('No payee');
        expect(footer().textContent).toContain('Food/Groceries');
    });
});

describe('merge candidates', () => {
    const serve = () => stubbed().on('GET', /\/transactions\/[^/]+\/merge-candidates$/, [CANDIDATE]);

    it('draw a card of the candidate\'s date, payee, counterparty and the edited row\'s own amount, at least 64 px tall', async () => {
        serve();
        mountEditor('phone', 'USD', { mode: editMode({ needsReview: true }) });

        const card = await within(sheet()).findByRole('button', { name: /Payee 2/ });
        expect(card.className).toContain('min-h-fixed-64px');
        expect(plain(card.textContent)).toContain('2026-12-22');
        expect(plain(card.textContent)).toContain('Food/Groceries');
        expect(plain(card.textContent)).toContain('-$1,800.00');
        expect(card).toHaveAttribute('aria-pressed', 'false');
    });

    it('omit the amount on a category\'s register (ADR-0134 E4)', async () => {
        serve();
        mountEditor('phone', 'USD', {
            mode: editMode({
                needsReview: true, sourceAccountId: GROCERIES_ID,
                postings: [{ legId: 'leg-1', counterpartyAccountId: SOURCE_ID, counterpartyAccountName: 'Checking A', amount: -1800, legMemo: null, legTags: [] }],
            }),
        });

        const card = await within(sheet()).findByRole('button', { name: /Payee 2/ });
        expect(plain(card.textContent)).not.toContain('1,800');
    });

    it('arm on a tap with the survivor note ending "Tap again to cancel.", and the footer becomes the fold\'s', async () => {
        serve();
        mountEditor('phone', 'USD', { mode: editMode({ needsReview: true }) });
        const card = await within(sheet()).findByRole('button', { name: /Payee 2/ });

        await userEvent.click(card);

        expect(card).toHaveAttribute('aria-pressed', 'true');
        expect(card).toHaveAccessibleDescription(/Tap again to cancel\.$/);
        expect(within(sheet()).getByText(/Tap again to cancel\.$/)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Fold into selected →' })).toBeInTheDocument();
        expect(footer().textContent).toContain('Fold into 2026-12-22');
        expect(footer().textContent).toContain('Payee 2');
    });

    it('clear on a second tap, and the footer is the edit\'s again', async () => {
        serve();
        mountEditor('phone', 'USD', { mode: editMode({ needsReview: true }) });
        const card = await within(sheet()).findByRole('button', { name: /Payee 2/ });

        await userEvent.click(card);
        await userEvent.click(card);

        expect(card).toHaveAttribute('aria-pressed', 'false');
        expect(screen.getByRole('button', { name: 'Accept' })).toBeInTheDocument();
    });

    it('fold sends the merge alone, at both versions, and no PATCH', async () => {
        serve();
        mountEditor('phone', 'USD', { mode: editMode({ needsReview: true }) });
        await userEvent.click(await within(sheet()).findByRole('button', { name: /Payee 2/ }));

        await userEvent.click(screen.getByRole('button', { name: 'Fold into selected →' }));

        await waitFor(() => expect(stubbed().callsTo('POST', MERGE)).toHaveLength(1));
        expect(stubbed().callsTo('POST', MERGE)[0]!.body).toEqual({ fromHeaderId: CANDIDATE_ID, fromVersion: 4, version: 1 });
        expect(stubbed().callsTo('PATCH', PATCH)).toHaveLength(0);
    });

    it('draw on a split too, under the header fields', async () => {
        serve();
        mountEditor('phone', 'USD', {
            mode: editMode({ needsReview: true, postings: splitSeed([{ counterparty: GROCERIES_ID, amount: -1 }, { counterparty: FUEL_ID, amount: -2 }]) }),
        });

        expect(await within(sheet()).findByRole('button', { name: /Payee 2/ })).toBeInTheDocument();
    });

    it('draw none for a new transaction', () => {
        serve();
        mountEditor('phone', 'USD', { mode: newMode() });

        expect(screen.getByRole('dialog', { name: 'New transaction' })).toBeInTheDocument();
        expect(within(sheet()).queryByText('Merge candidates:')).not.toBeInTheDocument();
    });
});

describe('an inherited memo and tags', () => {
    const INHERITED = { memo: 'Inherited memo', tags: ['tag-x'], fromAccountId: EUR_ID };

    it('show as the placeholder and the tags line, named for the account they come from', () => {
        mountEditor('phone', 'USD', { mode: editMode({ inherited: INHERITED }) });

        expect((screen.getByLabelText('Memo') as HTMLTextAreaElement).placeholder).toBe('Inherited memo');
        expect((screen.getByLabelText('Memo') as HTMLTextAreaElement).value).toBe('');
        expect(sheet().textContent).toContain('from Food/Groceries');
        expect(within(sheet()).getByRole('button', { name: /^Tags/ })).toHaveTextContent('tag-x');
    });

    it('a save that touches neither sends neither: an inherited note is not a clear', async () => {
        mountEditor('phone', 'USD', { mode: editMode({ inherited: INHERITED }) });
        await userEvent.type(screen.getByLabelText('Check #'), '17');

        await userEvent.click(screen.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(stubbed().callsTo('PATCH', PATCH)).toHaveLength(1));
        const body = stubbed().callsTo('PATCH', PATCH)[0]!.body as { notes?: { memo?: unknown; tags?: unknown } };
        expect(body.notes?.memo).toBeUndefined();
        expect(body.notes?.tags).toBeUndefined();
    });
});

describe('the tag limit', () => {
    it('names the limit in the row and holds Save off', () => {
        const many = Array.from({ length: 40 }, (_, i) => `tag-${i}`);
        mountEditor('phone', 'USD', { mode: newMode({ prefill: { tags: many } }) });

        expect(within(sheet()).getByRole('alert')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    });
});
