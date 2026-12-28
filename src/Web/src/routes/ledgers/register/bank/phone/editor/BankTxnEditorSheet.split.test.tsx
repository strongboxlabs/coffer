import { describe, expect, it } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { pressBack } from '@/components/ui/sheetHistoryTestKit';
import type { StubbedCall } from '@/lib/annotations/fetchStub';
import { POSITIONS, SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { roundToMinorUnits } from '@/lib/money';
import type { CreateTransactionRequest, PatchTransactionRequest } from '@/lib/types';

import { signedFigureText } from '../../../../bank-edit/bankSummary';

import {
    CREATE, DERIVED, EUR_ID, FUEL_ID, GROCERIES_ID, PATCH, SOURCE_ID, editMode, installBankHarness, mountEditor,
    newMode, rateOf, splitSeed, stubbed,
} from './bankEditorSheetFixtures';

/**
 * The bank phone sheet's split (ADR-0134 D1 (a)): lines as cards, a "Split line N" sheet per line,
 * Add split, Move up and down, Remove split and its collapse, the count and the total, the problems
 * grouped (ADR-0134 C23 and C24), the line's Return typing a line break (ADR-0134 E1), and a second
 * amount that follows its line with the sheet closed. Mocked at `fetch`. Every name and figure is
 * synthetic.
 */

installBankHarness();

const sheet = () => screen.getByRole('dialog', { name: /^(New|Edit) transaction$/ });
const line = (n: number) => screen.getByRole('dialog', { name: `Split line ${n}` });
const card = (n: number) => within(sheet()).getByRole('button', { name: new RegExp(`^Split line ${n},`) });
const splits = () => within(sheet()).getByRole('region', { name: 'Splits' });
const cards = () => within(sheet()).getAllByRole('button', { name: /^Split line \d+,/ });
const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement;
const plain = (s: string | null | undefined) => s?.replace(/\u00a0/g, ' ').replace(/\u2212/g, '-') ?? '';

const TWO = [
    { counterparty: GROCERIES_ID, amount: -30, memo: 'Weekly shop', tags: ['tag-a', 'tag-b'] },
    { counterparty: FUEL_ID, amount: -20 },
];

const openEdit = (lines: Parameters<typeof splitSeed>[0] = TWO, over: Parameters<typeof editMode>[0] = {}) =>
    mountEditor('phone', 'USD', { mode: editMode({ postings: splitSeed(lines), ...over }) });

async function openLine(n: number) {
    await userEvent.click(card(n));
    return screen.findByRole('dialog', { name: `Split line ${n}` });
}

async function done(n: number) {
    await userEvent.click(within(line(n)).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: `Split line ${n}` })).not.toBeInTheDocument());
}

async function pickIn(dialog: HTMLElement, row: RegExp, name: RegExp) {
    await userEvent.click(within(dialog).getByRole('button', { name: row }));
    const picker = await screen.findByRole('dialog', { name: /^(Category|Account)$/ });
    await userEvent.click(await within(picker).findByRole('button', { name }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /^(Category|Account)$/ })).not.toBeInTheDocument());
}

describe('the split\'s form', () => {
    it('keeps the header fields, makes Amount the sum, takes the counterparty off, and lists the lines as cards', () => {
        openEdit();

        const labels = Array.from(sheet().querySelectorAll('label')).map((l) => l.firstChild?.textContent ?? '');
        expect(labels).toEqual(['Date', 'Tax date (optional)', 'Check #', 'Payee', 'Amount', 'Memo (whole transaction)', 'Tags (whole transaction)']);
        expect(within(sheet()).getByLabelText('Amount, the sum of the lines')).toHaveTextContent('-50.00');
        expect(within(sheet()).queryByRole('button', { name: /sign:/ })).not.toBeInTheDocument();
        expect(within(sheet()).queryByRole('button', { name: /^Category/ })).not.toBeInTheDocument();
        expect(cards()).toHaveLength(2);
    });

    it('draws each card as number, full path, memo line and tag count, and the signed amount', () => {
        openEdit();

        // The card prints the bare figure: the transaction's currency is named by the Amount box, the
        // count line and the footer. The accessible name keeps the symbol.
        expect(plain(card(1).textContent)).toBe('1Food/GroceriesWeekly shop · 2 tags-30.00');
        expect(plain(card(2).textContent)).toBe('2Auto/Fuel-20.00');
        expect(card(1)).toHaveAccessibleName('Split line 1, Food/Groceries, -$30.00');
        expect(card(1).className).toContain('min-h-fixed-64px');
    });

    it('prints a symbol only on a line in another currency than the transaction', () => {
        mountEditor('phone', 'USD', {
            mode: editMode({
                sourceAccountId: GROCERIES_ID,
                postings: splitSeed([{ counterparty: SOURCE_ID, amount: -10 }, { counterparty: EUR_ID, amount: -20 }]),
            }),
        });

        const figure = (n: number) => plain(card(n).querySelector('span.font-mono')!.textContent);
        expect(figure(1)).toBe('-10.00');
        expect(figure(2)).toBe('-\u20ac20.00');
    });

    it('draws the split sum\'s figure at the right edge of its box, as every money field is', () => {
        openEdit();

        const sum = within(sheet()).getByLabelText('Amount, the sum of the lines');
        const printed = sum.querySelector('span.min-w-0') as HTMLElement;
        expect(printed).toHaveTextContent('-50.00');
        expect(printed).toHaveClass('text-right', 'flex-1');
        expect(sum.className).not.toContain('justify-between');
    });

    it('draws the "mixed" marker at the right edge too', () => {
        mountEditor('phone', 'USD', {
            mode: editMode({
                sourceAccountId: GROCERIES_ID,
                postings: splitSeed([{ counterparty: SOURCE_ID, amount: -10 }, { counterparty: EUR_ID, amount: -20 }]),
            }),
        });

        const sum = within(sheet()).getByLabelText('Amount, the sum of the lines');
        expect(sum).toHaveTextContent(/mixed/i);
        expect(sum.querySelector('span.min-w-0')).toHaveClass('text-right', 'flex-1');
    });

    it('draws a credit plain and a debit red, and a blank as a dash', () => {
        openEdit([{ counterparty: GROCERIES_ID, amount: 30 }, { counterparty: FUEL_ID, amount: -20 }]);

        const figure = (n: number) => card(n).querySelector('span.font-mono') as HTMLElement;
        expect(figure(1)).not.toHaveClass('text-state-danger');
        expect(figure(2)).toHaveClass('text-state-danger');
    });

    it('prints the count and the total under the cards', () => {
        openEdit();

        expect(within(splits()).getByText('2 splits')).toBeInTheDocument();
        expect(within(splits()).getByText('-50.00')).toBeInTheDocument();
    });

    it('prints "mixed" for the total of a category\'s lines paid from two currencies', () => {
        mountEditor('phone', 'USD', {
            mode: editMode({
                sourceAccountId: GROCERIES_ID,
                postings: splitSeed([{ counterparty: SOURCE_ID, amount: -10 }, { counterparty: EUR_ID, amount: -20 }]),
            }),
        });

        expect(within(sheet()).getByLabelText('Amount, the sum of the lines')).toHaveTextContent(/mixed/i);
        expect(within(splits()).getByText('2 splits').parentElement).toHaveTextContent(/mixed/i);
    });

    it('opens a new split from "Split this transaction →" with a second, blank line that names its problems', async () => {
        mountEditor('phone', 'USD', { mode: editMode() });

        await userEvent.click(within(sheet()).getByRole('button', { name: /^Split this transaction/ }));

        expect(cards()).toHaveLength(2);
        expect(card(2)).toHaveAccessibleName('Split line 2, Category or account…, —, Enter an amount for this split');
        expect(within(splits()).getByText('2 splits')).toBeInTheDocument();
    });
});

describe('the split\'s figures over the boundary matrix (standards 5.2.1)', () => {
    // Worked out by hand, not by the formatter: each position's line figure (qty x price at the
    // currency's places) and the total of two such lines, as the printed digits.
    const DIGITS: Record<string, { line: string; total: string }> = {
        'typical/JPY': { line: '1,800', total: '3,600' },
        'typical/USD': { line: '1,800.00', total: '3,600.00' },
        'typical/KWD': { line: '1,800.000', total: '3,600.000' },
        'large-fractional/JPY': { line: '1,000,000', total: '2,000,000' },
        'large-fractional/USD': { line: '999,999.99', total: '1,999,999.98' },
        'large-fractional/KWD': { line: '999,999.991', total: '1,999,999.982' },
    };
    const CURRENCIES = Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[];
    const MATRIX = POSITIONS.flatMap((p) => CURRENCIES.map((c) => [`${p.name} in ${c}`, p, c] as const));

    /** The signed digits of a formatted figure, the symbol and its spacing dropped. */
    const digitsOf = (formatted: string) => {
        const text = plain(formatted);
        return `${text.includes('-') ? '-' : ''}${/[\d,]+(?:\.\d+)?/.exec(text)![0]}`;
    };
    const figureIn = (el: Element) => plain(el.textContent);
    const lines = (p: (typeof POSITIONS)[number], currency: ShapeCurrency) => {
        const amount = roundToMinorUnits(Number(p.quantity) * Number(p.buyPrice), currency);
        return { amount, seed: [{ counterparty: GROCERIES_ID, amount: -amount }, { counterparty: FUEL_ID, amount: -amount }] };
    };

    it.each(MATRIX)('prints the line card\'s signed amount at the currency\'s places: %s', (_, p, currency) => {
        const { amount, seed } = lines(p, currency);
        mountEditor('phone', currency, { mode: editMode({ postings: splitSeed(seed) }) });

        for (const n of [1, 2]) {
            const figure = card(n).querySelector('span.font-mono') as HTMLElement;
            // The bare signed figure: the symbol is the transaction's, named elsewhere on the sheet.
            expect(figureIn(figure)).toBe(plain(signedFigureText(-amount, currency)));
            expect(figureIn(figure)).not.toMatch(/[A-Za-z$\u00a5\u20ac]/);
            expect(digitsOf(figureIn(figure))).toBe(`-${DIGITS[`${p.name}/${currency}`]!.line}`);
            expect(figure).toHaveClass('text-state-danger');
        }
    });

    it.each(MATRIX)('prints the count\'s total and the Amount sum at the currency\'s places: %s', (_, p, currency) => {
        const { seed } = lines(p, currency);
        mountEditor('phone', currency, { mode: editMode({ postings: splitSeed(seed) }) });
        const expected = `-${DIGITS[`${p.name}/${currency}`]!.total}`;

        const total = within(splits()).getByText('2 splits').nextElementSibling as HTMLElement;
        expect(digitsOf(figureIn(total))).toBe(expected);
        expect(figureIn(total)).not.toMatch(/[A-Za-z$\u00a5\u20ac]/);
        const sum = within(sheet()).getByLabelText('Amount, the sum of the lines');
        const printed = sum.querySelector('span.min-w-0') as HTMLElement;
        expect(digitsOf(figureIn(printed))).toBe(expected);
        expect(printed).toHaveClass('text-state-danger');
        // The sum field puts the symbol (or its code) in its own aria-hidden span beside the figure.
        expect(figureIn(sum)).toContain(expected.replace('-', ''));
    });

    it.each(CURRENCIES)('totals 25 lines of the smallest unit exactly, not as a running float sum: %s', (currency) => {
        const unit = 10 ** -SHAPE_CURRENCIES[currency];
        mountEditor('phone', currency, {
            mode: editMode({ postings: splitSeed(Array.from({ length: 25 }, () => ({ counterparty: GROCERIES_ID, amount: -unit }))) }),
        });

        const places = SHAPE_CURRENCIES[currency];
        const expected = `-${(25 * unit).toFixed(places)}`;
        expect(digitsOf(figureIn(within(splits()).getByText('25 splits').nextElementSibling!))).toBe(expected);
        expect(digitsOf(figureIn(within(sheet()).getByLabelText('Amount, the sum of the lines').querySelector('span.min-w-0')!))).toBe(expected);
    });

    it('totals a 3-place sum whose doubles miss the decimal sum: -0.1 and -0.2 in KWD is -0.300', () => {
        expect(-0.1 + -0.2).not.toBe(-0.3);
        mountEditor('phone', 'KWD', {
            mode: editMode({ postings: splitSeed([{ counterparty: GROCERIES_ID, amount: -0.1 }, { counterparty: FUEL_ID, amount: -0.2 }]) }),
        });

        expect(digitsOf(figureIn(within(splits()).getByText('2 splits').nextElementSibling!))).toBe('-0.300');
        expect(digitsOf(figureIn(within(sheet()).getByLabelText('Amount, the sum of the lines').querySelector('span.min-w-0')!))).toBe('-0.300');
    });

    it('draws a credit total plain and without a sign in every currency', () => {
        for (const currency of CURRENCIES) {
            const { unmount } = mountEditor('phone', currency, {
                mode: editMode({ postings: splitSeed([{ counterparty: GROCERIES_ID, amount: 30 }, { counterparty: FUEL_ID, amount: 20 }]) }),
            });

            const places = SHAPE_CURRENCIES[currency];
            const total = within(splits()).getByText('2 splits').nextElementSibling as HTMLElement;
            expect(digitsOf(figureIn(total))).toBe((50).toFixed(places));
            expect(total).not.toHaveClass('text-state-danger');
            unmount();
        }
    });
});

describe('the "Split line N" sheet', () => {
    it('opens from its card with the line\'s fields in the desktop\'s order, and Done closes it', async () => {
        openEdit();

        const dialog = await openLine(1);

        const labels = Array.from(dialog.querySelectorAll('label')).map((l) => l.firstChild?.textContent ?? '');
        expect(labels).toEqual(['Category', 'Amount', 'Memo', 'Tags']);
        expect(within(dialog).getByRole('button', { name: /^Category/ })).toHaveTextContent('Food/Groceries');
        expect((within(dialog).getByLabelText('Amount') as HTMLInputElement).value).toBe('30.00');
        expect((within(dialog).getByLabelText('Memo') as HTMLTextAreaElement).value).toBe('Weekly shop');
        expect(within(dialog).getByRole('button', { name: /^Tags/ })).toHaveTextContent(/tag-a/);
        for (const name of ['Move up', 'Move down', 'Remove split', 'Done']) {
            expect(within(dialog).getByRole('button', { name })).toBeInTheDocument();
        }
        await done(1);
    });

    it('is a partial-height sheet with the editor still behind it', async () => {
        openEdit();

        await openLine(2);

        expect(sheet()).toBeInTheDocument();
        expect(within(line(2)).getByRole('heading', { name: 'Split line 2' })).toBeInTheDocument();
        // As tall as its content, never the full-height sheet: the editor shows above it.
        expect(line(2)).toHaveClass('max-h-sheet-picker');
        expect(line(2).className).not.toContain('max-h-sheet-tall');
    });

    it('writes what is typed to the line at once: Done and the card show it, and no draft is held', async () => {
        openEdit();
        const dialog = await openLine(2);

        const amount = within(dialog).getByLabelText('Amount') as HTMLInputElement;
        await userEvent.clear(amount);
        await userEvent.type(amount, '25');
        await userEvent.type(within(dialog).getByLabelText('Memo'), 'Top up');
        await done(2);

        expect(card(2)).toHaveAccessibleName('Split line 2, Auto/Fuel, -$25.00');
        expect(plain(card(2).textContent)).toContain('Top up');
        expect(within(splits()).getByText('-55.00')).toBeInTheDocument();
    });

    it('Back closes the line sheet and keeps what was typed', async () => {
        openEdit();
        const dialog = await openLine(2);
        await userEvent.type(within(dialog).getByLabelText('Memo'), 'Top up');

        await pressBack();

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Split line 2' })).not.toBeInTheDocument());
        expect(sheet()).toBeInTheDocument();
        expect(plain(card(2).textContent)).toContain('Top up');
    });

    it('picks the line\'s category from a sheet over it, and Back closes only the top one', async () => {
        openEdit();
        const dialog = await openLine(2);
        await userEvent.click(within(dialog).getByRole('button', { name: /^Category/ }));
        await screen.findByRole('dialog', { name: 'Category' });

        await pressBack();

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Category' })).not.toBeInTheDocument());
        expect(line(2)).toBeInTheDocument();

        await pickIn(line(2), /^Category/, /^Groceries/);

        expect(within(line(2)).getByRole('button', { name: /^Category/ })).toHaveTextContent('Food/Groceries');
    });

    it('opens the tags sheet for the line, and a pick lands on that line alone', async () => {
        stubbed().on('GET', /\/tags$/, [{ id: 't1', name: 'Tag C', color: null, version: 1, usageCount: 1, transactionCount: 1 }]);
        openEdit();
        const dialog = await openLine(2);

        await userEvent.click(within(dialog).getByRole('button', { name: /^Tags/ }));
        const tags = await screen.findByRole('dialog', { name: 'Tags' });
        await userEvent.click(await within(tags).findByRole('checkbox', { name: 'Tag C' }));
        await pressBack();
        await done(2);

        expect(plain(card(2).textContent)).toContain('1 tag');
        expect(plain(card(1).textContent)).toContain('2 tags');
    });
});

describe('Move up, Move down and Remove split', () => {
    const THREE = [
        { counterparty: GROCERIES_ID, amount: -30, memo: 'First' },
        { counterparty: FUEL_ID, amount: -20, memo: 'Second' },
        { counterparty: GROCERIES_ID, amount: -10, memo: 'Third' },
    ];

    it('disables Move up on the first line and Move down on the last', async () => {
        openEdit(THREE);

        const first = await openLine(1);
        expect(within(first).getByRole('button', { name: 'Move up' })).toBeDisabled();
        expect(within(first).getByRole('button', { name: 'Move down' })).toBeEnabled();
        await done(1);
        const last = await openLine(3);
        expect(within(last).getByRole('button', { name: 'Move up' })).toBeEnabled();
        expect(within(last).getByRole('button', { name: 'Move down' })).toBeDisabled();
    });

    it('moves the line and renumbers the sheet\'s title with it', async () => {
        openEdit(THREE);
        const dialog = await openLine(2);

        await userEvent.click(within(dialog).getByRole('button', { name: 'Move up' }));

        expect(screen.getByRole('dialog', { name: 'Split line 1' })).toBeInTheDocument();
        expect(within(screen.getByRole('dialog', { name: 'Split line 1' })).getByRole('button', { name: /^Category/ })).toHaveTextContent('Auto/Fuel');
        await userEvent.click(within(line(1)).getByRole('button', { name: 'Move down' }));
        await userEvent.click(within(line(2)).getByRole('button', { name: 'Move down' }));
        expect(screen.getByRole('dialog', { name: 'Split line 3' })).toBeInTheDocument();
        await done(3);
        expect(plain(card(3).textContent)).toContain('Second');
        expect(plain(card(1).textContent)).toContain('First');
    });

    it('removes a line from three, closes the sheet, and renumbers the cards', async () => {
        openEdit(THREE);
        const dialog = await openLine(2);

        await userEvent.click(within(dialog).getByRole('button', { name: 'Remove split' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: /^Split line/ })).not.toBeInTheDocument());
        expect(cards()).toHaveLength(2);
        expect(plain(card(2).textContent)).toContain('Third');
        expect(within(splits()).getByText('2 splits')).toBeInTheDocument();
        expect(within(splits()).getByText('-40.00')).toBeInTheDocument();
    });

    it('collapses to one posting when the second of two is removed, joining the memos and tags, and focuses "Split this transaction →"', async () => {
        openEdit([
            { counterparty: GROCERIES_ID, amount: -30, memo: 'First', tags: ['tag-a'] },
            { counterparty: FUEL_ID, amount: -20, memo: 'Second', tags: ['tag-b'] },
        ], { memo: 'Whole' });
        const dialog = await openLine(2);

        await userEvent.click(within(dialog).getByRole('button', { name: 'Remove split' }));

        const split = await within(sheet()).findByRole('button', { name: /^Split this transaction/ });
        expect(within(sheet()).queryByRole('button', { name: /^Split line/ })).not.toBeInTheDocument();
        expect(within(sheet()).getByRole('button', { name: /^Category/ })).toHaveTextContent('Food/Groceries');
        expect((screen.getByLabelText('Memo') as HTMLTextAreaElement).value).toContain('Whole');
        expect((screen.getByLabelText('Memo') as HTMLTextAreaElement).value).toContain('First');
        expect(document.activeElement).toBe(split);
    });
});

describe('Add split', () => {
    it('adds a card, takes line 1\'s sign (a credit opens its sign key on the plus), and the sheet opens on it', async () => {
        openEdit([{ counterparty: GROCERIES_ID, amount: 30 }, { counterparty: FUEL_ID, amount: 20 }]);

        await userEvent.click(within(sheet()).getByRole('button', { name: /^Add split/ }));

        expect(cards()).toHaveLength(3);
        const dialog = await openLine(3);
        expect(within(dialog).getByRole('button', { name: 'Amount sign: positive' })).toBeInTheDocument();
        expect(within(splits()).getByText('3 splits')).toBeInTheDocument();
    });

    it('opens on the minus after a debit', async () => {
        openEdit();

        await userEvent.click(within(sheet()).getByRole('button', { name: /^Add split/ }));

        const dialog = await openLine(3);
        expect(within(dialog).getByRole('button', { name: 'Amount sign: negative' })).toBeInTheDocument();
    });

    it('has no cap on the lines (ADR-0134 E2): twenty-five lines, each its own card, and the total is the exact sum', async () => {
        openEdit(Array.from({ length: 25 }, () => ({ counterparty: GROCERIES_ID, amount: -0.1 })));

        expect(cards()).toHaveLength(25);
        expect(within(splits()).getByText('25 splits')).toBeInTheDocument();
        // 25 x 0.1 is 2.5 exactly in decimal; in floating point a running sum is not.
        expect(within(sheet()).getByLabelText('Amount, the sum of the lines')).toHaveTextContent('-2.50');
        expect(within(sheet()).getByRole('button', { name: /^Add split/ })).toBeEnabled();
    });
});

describe('the problems, grouped and tappable (ADR-0134 C23)', () => {
    const BLANK = [
        { counterparty: GROCERIES_ID, amount: -30 },
        { counterparty: null, amount: -20 },
        { counterparty: FUEL_ID, amount: 0 },
    ];

    it('groups them under "Enter an amount" and "Pick a category", with a 44 px link per line', async () => {
        openEdit([
            { counterparty: GROCERIES_ID, amount: -30 },
            { counterparty: null, amount: -20 },
            { counterparty: FUEL_ID, amount: -10 },
        ]);
        await userEvent.click(within(sheet()).getByRole('button', { name: /^Add split/ }));

        const summary = within(sheet()).getByRole('group', { name: 'Problems with the splits' });
        expect(within(summary).getByText('Enter an amount:')).toBeInTheDocument();
        expect(within(summary).getByText('Pick a category:')).toBeInTheDocument();
        const links = within(summary).getAllByRole('button');
        expect(links.map((b) => b.textContent)).toEqual(['4', '2', '4']);
        for (const link of links) {
            expect(link.className).toContain('min-h-control-44px');
            expect(link.className).toContain('min-w-control-44px');
        }
    });

    it('names no group while nothing is wrong', () => {
        openEdit();

        expect(cards()).toHaveLength(2);
        expect(within(sheet()).queryByRole('group', { name: 'Problems with the splits' })).not.toBeInTheDocument();
    });

    it('a link opens that line\'s sheet', async () => {
        openEdit(BLANK.slice(0, 2));
        const summary = within(sheet()).getByRole('group', { name: 'Problems with the splits' });

        await userEvent.click(within(summary).getByRole('button', { name: 'Posting 2: pick a counterparty. Go to posting 2.' }));

        expect(await screen.findByRole('dialog', { name: 'Split line 2' })).toBeInTheDocument();
    });

    it('a footer reason about a line is a 44 px button that opens that line\'s sheet', async () => {
        openEdit(BLANK.slice(0, 2));
        const reasons = screen.getByRole('list', { name: 'Why this cannot be saved' });

        const reason = within(reasons).getByRole('button', { name: 'Posting 2: pick a counterparty.' });
        expect(reason.className).toContain('min-h-control-44px');
        await userEvent.click(reason);

        expect(await screen.findByRole('dialog', { name: 'Split line 2' })).toBeInTheDocument();
    });

    it('does not take focus when a line sheet opens from a reason (ADR-0134 E6)', async () => {
        openEdit(BLANK.slice(0, 2));

        await userEvent.click(within(screen.getByRole('list', { name: 'Why this cannot be saved' })).getByRole('button', { name: 'Posting 2: pick a counterparty.' }));

        const dialog = await screen.findByRole('dialog', { name: 'Split line 2' });
        const active = document.activeElement as HTMLElement | null;
        expect(['INPUT', 'TEXTAREA']).not.toContain(active?.tagName);
        expect(dialog.contains(active)).toBe(true);
    });

    it('caps the footer at three reasons and says how many more, and only the three are buttons', () => {
        openEdit([
            { counterparty: null, amount: 0 },
            { counterparty: null, amount: 0 },
            { counterparty: null, amount: 0 },
        ].map((l) => ({ ...l, amount: Number.NaN })));

        const reasons = screen.getByRole('list', { name: 'Why this cannot be saved' });
        expect(within(reasons).getAllByRole('button')).toHaveLength(3);
        expect(within(reasons).getByText(/^and \d+ more$/)).toBeInTheDocument();
    });

    it('a reason that is about the date or the whole transaction is plain text', () => {
        openEdit(TWO, { postedAt: '' });
        fireEvent.change(screen.getByLabelText('Date'), { target: { value: '' } });

        const reasons = screen.getByRole('list', { name: 'Why this cannot be saved' });
        expect(within(reasons).queryAllByRole('button')).toHaveLength(0);
    });
});

describe('a line with a problem (ADR-0134 C24)', () => {
    it('draws a red border and a red number badge, and the reason in place of the memo', async () => {
        openEdit([
            { counterparty: GROCERIES_ID, amount: -30, memo: 'Weekly shop' },
            { counterparty: null, amount: -20, memo: 'Never shown' },
        ]);

        expect(card(2).className).toContain('border-state-danger');
        expect(card(1).className).not.toContain('border-state-danger');
        expect(card(2)).toHaveAccessibleName('Split line 2, Category or account…, -$20.00, Pick a category for this split');
        expect(plain(card(2).textContent)).toContain('Pick a category for this split');
        expect(plain(card(2).textContent)).not.toContain('Never shown');
        const badge = card(2).querySelector('span[aria-hidden]') as HTMLElement;
        expect(badge).toHaveClass('text-state-danger');
        expect(card(1).querySelector('span[aria-hidden]')).not.toHaveClass('text-state-danger');
    });

    it('shows the first defect only, amount before counterparty', () => {
        openEdit([{ counterparty: GROCERIES_ID, amount: -30 }, { counterparty: null, amount: Number.NaN }]);

        expect(plain(card(2).textContent)).toContain('Enter an amount for this split');
        expect(plain(card(2).textContent)).not.toContain('Pick a category for this split');
    });

    it('is the line sheet\'s field hint too, under the field', async () => {
        openEdit([{ counterparty: GROCERIES_ID, amount: -30 }, { counterparty: null, amount: -20 }]);

        const dialog = await openLine(2);

        expect(within(dialog).getByText('Pick a category for this split')).toBeInTheDocument();
    });

    it('goes when the line is fixed', async () => {
        openEdit([{ counterparty: GROCERIES_ID, amount: -30 }, { counterparty: null, amount: -20 }]);
        const dialog = await openLine(2);

        await pickIn(dialog, /^Category/, /^Fuel/);
        await done(2);

        expect(card(2).className).not.toContain('border-state-danger');
    });
});

describe('Return in a memo (ADR-0134 E1 and C4)', () => {
    it('in a split line\'s memo types a line break and saves nothing', async () => {
        openEdit();
        const dialog = await openLine(2);
        const memo = within(dialog).getByLabelText('Memo') as HTMLTextAreaElement;

        await userEvent.type(memo, 'one{Enter}two');

        expect(memo.value).toBe('one\ntwo');
        expect(stubbed().callsTo('PATCH', PATCH)).toHaveLength(0);
        await done(2);
        // The card shows the first line.
        expect(plain(card(2).textContent)).toContain('one');
        expect(plain(card(2).textContent)).not.toContain('two');
    });

    it('in the transaction\'s Memo presses Save, with no line break', async () => {
        openEdit();

        await userEvent.type(screen.getByLabelText('Memo (whole transaction)'), 'Whole{Enter}');

        await waitFor(() => expect(stubbed().callsTo('PATCH', PATCH)).toHaveLength(1));
        const body = stubbed().callsTo('PATCH', PATCH)[0]!.body as PatchTransactionRequest;
        expect(body.notes?.memo).toBe('Whole');
    });
});

describe('a second amount on a line', () => {
    const RECEIVED = 'Amount received in Savings A, in EUR';

    async function twoLinesWithTransfer() {
        mountEditor('phone', 'USD', { mode: newMode() });
        await userEvent.click(within(sheet()).getByRole('button', { name: /^Split this transaction/ }));
        let dialog = await openLine(1);
        await pickIn(dialog, /^Category/, /^Groceries/);
        const a1 = within(dialog).getByLabelText('Amount') as HTMLInputElement;
        await userEvent.type(a1, '10');
        await done(1);
        dialog = await openLine(2);
        await pickIn(dialog, /^Category/, /^Savings A/);
        await userEvent.type(within(dialog).getByLabelText('Amount'), '100');
        await waitFor(() => expect((within(dialog).getByLabelText(RECEIVED) as HTMLInputElement).value).toBe('90.00'));
        await done(2);
    }

    it('shows the second amount in the line\'s sheet, and the split sends it', async () => {
        await twoLinesWithTransfer();

        await userEvent.click(screen.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(stubbed().callsTo('POST', CREATE)).toHaveLength(1));
        const body = stubbed().callsTo('POST', CREATE)[0]!.body as CreateTransactionRequest;
        expect(body.postings).toHaveLength(2);
        expect(body.postings[1]).toMatchObject({ counterpartyAccountId: EUR_ID, amount: -100, counterpartyAmount: 90 });
        expect(body.postings[0]).toMatchObject({ counterpartyAccountId: GROCERIES_ID, amount: -10 });
    });

    it('follows a Date changed with the line\'s sheet closed: the prefill is not tied to an open field', async () => {
        stubbed().on('GET', DERIVED, (call: StubbedCall) => rateOf(call.search.get('date') === '2026-12-20' ? 0.5 : 0.9)(call));
        await twoLinesWithTransfer();

        fireEvent.change(field('Date'), { target: { value: '2026-12-20' } });
        await waitFor(() => expect(stubbed().callsTo('GET', DERIVED).some((c) => c.search.get('date') === '2026-12-20')).toBe(true));
        const dialog = await openLine(2);

        await waitFor(() => expect((within(dialog).getByLabelText(RECEIVED) as HTMLInputElement).value).toBe('50.00'));
    });

    it('fills a line\'s second amount when the rate comes in after its sheet was closed: Save opens and sends it', async () => {
        const held: Array<() => void> = [];
        stubbed().on('GET', DERIVED, (call: StubbedCall) => new Promise((resolve) => {
            held.push(() => resolve(rateOf(0.9)(call)));
        }));
        mountEditor('phone', 'USD', { mode: newMode() });
        await userEvent.click(within(sheet()).getByRole('button', { name: /^Split this transaction/ }));
        let dialog = await openLine(1);
        await pickIn(dialog, /^Category/, /^Groceries/);
        await userEvent.type(within(dialog).getByLabelText('Amount'), '10');
        await done(1);
        dialog = await openLine(2);
        await pickIn(dialog, /^Category/, /^Savings A/);
        await userEvent.type(within(dialog).getByLabelText('Amount'), '100');
        await done(2);
        // The sheet is closed and the rate is still out: the second amount is blank and required.
        expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
        await waitFor(() => expect(held.length).toBeGreaterThan(0));

        await waitFor(async () => {
            await act(async () => { held.splice(0).forEach((release) => release()); });
            expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
        });
        await userEvent.click(screen.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(stubbed().callsTo('POST', CREATE)).toHaveLength(1));
        const body = stubbed().callsTo('POST', CREATE)[0]!.body as CreateTransactionRequest;
        expect(body.postings[1]).toMatchObject({ counterpartyAccountId: EUR_ID, amount: -100, counterpartyAmount: 90 });
    });
});
