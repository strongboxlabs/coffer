import { describe, expect, it } from 'vitest';

import { formatCurrency } from '@/lib/money';
import type { BudgetCategoryRow } from '@/lib/types';

import { blockedTargetWords, budgetRowFigures, differenceText, targetTitle, typedInWords } from './budgetRowFigures';

// What a budget row says about itself, over invented figures.

const row = (over: Partial<BudgetCategoryRow> = {}): BudgetCategoryRow => ({
    categoryId: 'cat-a', name: 'Category A', parentId: null, actual: 100, typical: 100,
    target: null, targetCurrencyCode: null, mark: 100, targetVersion: 0, ...over,
});
const gap = (fromCurrency: string, toCurrency = 'USD', date = '2026-03-08') => ({
    fromCurrency, toCurrency, date, reason: 'rate_unavailable' as const,
});

describe('the difference', () => {
    it.each([
        ['over', { actual: 130.5, mark: 100 }, { kind: 'over', amount: 30.5 }, '+$30.50'],
        ['under', { actual: 40, mark: 100 }, { kind: 'under', amount: 60 }, '−$60.00'],
        ['at the mark', { actual: 100, mark: 100 }, { kind: 'at' }, '—'],
        ['with no mark', { actual: 25, mark: null }, { kind: 'new' }, 'new'],
    ] as const)('reads %s', (_name, over, difference, text) => {
        const figures = budgetRowFigures(row(over), 'USD');
        expect(figures.difference).toEqual(difference);
        expect(differenceText(figures.difference, 'USD')).toBe(text);
    });

    it('is judged as the two figures print: a spend a hair over a mark that prints the same is at it', () => {
        expect(budgetRowFigures(row({ actual: 100.004, mark: 100 }), 'USD').difference).toEqual({ kind: 'at' });
        expect(budgetRowFigures(row({ actual: 100.4, mark: 100 }), 'JPY').difference).toEqual({ kind: 'at' });
        expect(budgetRowFigures(row({ actual: 100.5, mark: 100 }), 'JPY').difference).toEqual({ kind: 'over', amount: 1 });
    });

    it('names the missing rate, and has no text of its own, when the spend or the mark needs one', () => {
        const missing = [gap('CAD')];
        const spend = budgetRowFigures(row({ actual: null, rateUnavailable: missing }), 'USD');
        expect(spend.difference).toEqual({ kind: 'no-rate', missing });
        expect(differenceText(spend.difference, 'USD')).toBeNull();

        const mark = budgetRowFigures(row({ mark: null, rateUnavailable: missing }), 'USD');
        expect(mark.difference).toEqual({ kind: 'no-rate', missing });
    });

    it('prints in the currency it is given', () => {
        expect(differenceText({ kind: 'over', amount: 1234.5 }, 'JPY')).toBe(`+${formatCurrency(1234.5, 'JPY')}`);
        expect(differenceText({ kind: 'under', amount: 1.235 }, 'KWD')).toBe(`−${formatCurrency(1.235, 'KWD')}`);
    });
});

describe('the target cell', () => {
    it('shows the mark, solid when a target is stored and as the usual when it is not', () => {
        const typed = budgetRowFigures(row({ target: 300, targetCurrencyCode: 'USD', mark: 300 }), 'USD');
        expect(typed).toMatchObject({ typed: true, unconverted: false, target: { kind: 'figure', amount: 300 } });

        const derived = budgetRowFigures(row({ mark: 250 }), 'USD');
        expect(derived).toMatchObject({ typed: false, unconverted: false, target: { kind: 'figure', amount: 250 } });
    });

    it('shows nothing to compare against for a row with no history and no target', () => {
        expect(budgetRowFigures(row({ mark: null, typical: null }), 'USD').target).toEqual({ kind: 'none' });
    });

    it('reads "no rate" for a stored target that did not convert, and names its own pair first', () => {
        const own = gap('EUR');
        const other = gap('CAD', 'USD', '2026-03-02');
        const figures = budgetRowFigures(row({
            target: null, targetCurrencyCode: 'EUR', mark: null, rateUnavailable: [other, own],
        }), 'USD');

        expect(figures).toMatchObject({ typed: true, unconverted: true });
        expect(figures.target).toEqual({ kind: 'no-rate', missing: [own] });
    });

    it('names every missing rate of the row when the mark needs one and no target is stored', () => {
        const missing = [gap('CAD'), gap('EUR')];
        expect(budgetRowFigures(row({ mark: null, rateUnavailable: missing }), 'USD').target)
            .toEqual({ kind: 'no-rate', missing });
    });

    it('a stored zero is a target and not an absent one', () => {
        const figures = budgetRowFigures(row({ target: 0, targetCurrencyCode: 'USD', mark: 0 }), 'USD');
        expect(figures).toMatchObject({ typed: true, unconverted: false, target: { kind: 'figure', amount: 0 } });
    });
});

describe('the words', () => {
    it('say what the cell is', () => {
        const unconverted = budgetRowFigures(row({ target: null, targetCurrencyCode: 'EUR', mark: null }), 'USD');
        expect(typedInWords({ targetCurrencyCode: 'EUR' })).toBe('Typed in EUR, which has no rate for this month.');
        expect(targetTitle(unconverted, { targetCurrencyCode: 'EUR' }))
            .toBe('Your target. Typed in EUR, which has no rate for this month. Press Enter on the empty field to clear it, or type a new one.');
        expect(targetTitle({ typed: true, unconverted: false }, { targetCurrencyCode: 'USD' }))
            .toBe('Your target. Clear it to go back to the usual.');
        expect(targetTitle({ typed: false, unconverted: false }, { targetCurrencyCode: null })).toBe('Set a target');
    });

    it('name the blocker when a target cannot be set', () => {
        expect(blockedTargetWords('Category B')).toBe(
            '“Category B” already has a target for this month, and one target covers everything beneath it. Clear that one to set this.',
        );
    });
});
