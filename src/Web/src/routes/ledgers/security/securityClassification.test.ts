import { describe, expect, it } from 'vitest';

import {
    EQUITY_SIZES, EQUITY_STYLES, FI_CREDITS, FI_DURATIONS, REGIONS, SLEEVE_CLASSES, TAX_CHARACTERS, VEHICLE_TYPES,
    newSleeve, optionLabel, sleevesTotal, sleevesTotalIsWhole, sleevesTotalText,
} from './securityClassification';

// The classification options Edit security offers: the same values, order and words in the
// desktop's selects and the phone's picker rows (ADR-0067).

describe('classification options', () => {
    it('lists each axis in the order the dialog has always offered it', () => {
        expect(VEHICLE_TYPES.map((o) => o.value)).toEqual([
            'mutual_fund', 'etf', 'stock', 'money_market', 'cit', 'separate_account', 'plan_529', 'option', 'cd', 'bond', 'other',
        ]);
        expect(REGIONS.map((o) => o.value)).toEqual(['us', 'developed_ex_us', 'emerging', 'global', 'na']);
        expect(EQUITY_SIZES.map((o) => o.value)).toEqual(['large', 'mid', 'small']);
        expect(EQUITY_STYLES.map((o) => o.value)).toEqual(['value', 'blend', 'growth']);
        expect(FI_DURATIONS.map((o) => o.value)).toEqual(['short', 'intermediate', 'long']);
        expect(FI_CREDITS.map((o) => o.value)).toEqual(['government', 'investment_grade', 'high_yield']);
        expect(SLEEVE_CLASSES.map((o) => o.value)).toEqual(['equity', 'fixed_income', 'cash', 'real_assets', 'alternative']);
    });

    it('names a code with its underscores as spaces, and the tax character with its hyphen', () => {
        expect(optionLabel('developed_ex_us')).toBe('developed ex us');
        expect(VEHICLE_TYPES.find((o) => o.value === 'plan_529')!.label).toBe('plan 529');
        expect(FI_CREDITS.find((o) => o.value === 'investment_grade')!.label).toBe('investment grade');
        expect(TAX_CHARACTERS).toEqual([
            { value: 'taxable', label: 'taxable' },
            { value: 'tax_managed', label: 'tax-managed' },
            { value: 'tax_exempt', label: 'tax-exempt' },
        ]);
    });
});

describe('look-through sleeves', () => {
    it('adds a sleeve of equity, any region and no weight', () => {
        expect(newSleeve()).toEqual({ assetClass: 'equity', region: null, weight: 0 });
    });

    it('totals the weights, counting one that is not a number for nothing', () => {
        const row = (weight: number) => ({ assetClass: 'equity', region: null, weight });
        expect(sleevesTotal([])).toBe(0);
        expect(sleevesTotal([row(60), row(30), row(10)])).toBe(100);
        expect(sleevesTotal([row(60), row(Number.NaN), row(Number.POSITIVE_INFINITY)])).toBe(60);
    });

    it('is whole at 100 to the one place it prints at, and prints its total at one place', () => {
        expect(sleevesTotalIsWhole(100)).toBe(true);
        expect(sleevesTotalIsWhole(100.04)).toBe(true);
        expect(sleevesTotalIsWhole(99.96)).toBe(true);
        expect(sleevesTotalIsWhole(100.06)).toBe(false);
        expect(sleevesTotalIsWhole(99.9)).toBe(false);
        expect(sleevesTotalText(100)).toBe('100.0%');
        expect(sleevesTotalText(33.333)).toBe('33.3%');
    });
});
