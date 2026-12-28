import { describe, expect, it } from 'vitest';

import type { RegisterFilterArgs } from '@/lib/api/register';
import { POSITIONS, SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { formatCurrency } from '@/lib/money';
import type { AccountSummary, SecuritySummary, TagDto } from '@/lib/types';

import {
    amountBoundOf,
    clearChipPatch,
    clearedFilter,
    counterpartyNamer,
    filterDimensionCount,
    idsOrNone,
    matchCountLabel,
    patchedFilter,
    registerFilterChips,
    securityNamer,
    tagNameOptions,
    type FilterChipContext,
} from './registerFilterModel';

/**
 * What the register's Filter says about itself, apart from any markup. The amount range's
 * chip is money, so it runs over the boundary matrix (engineering standards 5.2.1): each
 * position's cost as the bound, in every currency of the money dimension. Every name and
 * figure is synthetic.
 */

const CURRENCIES = Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[];
const MATRIX = POSITIONS.flatMap((p) => CURRENCIES.map((c) => [`${p.name} in ${c}`, p, c] as const));

const account = (id: string, name: string): AccountSummary => ({ id, name } as AccountSummary);
const SECURITIES = [
    { id: 'sec-1', ticker: 'IDX', name: 'Index Fund' },
    { id: 'sec-2', ticker: null, name: 'Bond Fund' },
] as SecuritySummary[];

const CONTEXT: FilterChipContext = {
    accounts: [account('cat-1', 'Dividends'), account('cat-2', 'Fees')],
    categoryPaths: new Map([['cat-1', 'Income / Dividends']]),
    securities: SECURITIES,
    currency: 'USD',
};

describe('filterDimensionCount', () => {
    it('is zero for no filter and for a search alone', () => {
        expect(filterDimensionCount({})).toBe(0);
        expect(filterDimensionCount({ search: 'rebalance' })).toBe(0);
        expect(filterDimensionCount({ includeSubcategories: true })).toBe(0);
    });

    it('counts each popover dimension once, however many values it holds', () => {
        expect(filterDimensionCount({ dateFrom: '2026-01-01' })).toBe(1);
        expect(filterDimensionCount({ dateFrom: '2026-01-01', dateTo: '2026-02-01' })).toBe(1);
        expect(filterDimensionCount({ amountMin: 0 })).toBe(1);
        expect(filterDimensionCount({ amountMin: 1, amountMax: 2 })).toBe(1);
        expect(filterDimensionCount({ categoryIds: ['a', 'b'], tags: ['x', 'y'], securityIds: ['s'] })).toBe(3);
        expect(filterDimensionCount({
            search: 'q', dateTo: '2026-02-01', amountMax: 9, categoryIds: ['a'], tags: ['x'], securityIds: ['s'],
        })).toBe(5);
    });

    it('reads an empty list as no filter', () => {
        expect(filterDimensionCount({ categoryIds: [], tags: [], securityIds: [] })).toBe(0);
    });
});

describe('matchCountLabel', () => {
    it('says match for one and matches otherwise', () => {
        expect(matchCountLabel(0)).toBe('0 matches');
        expect(matchCountLabel(1)).toBe('1 match');
        expect(matchCountLabel(2)).toBe('2 matches');
    });
});

describe('registerFilterChips', () => {
    it('is empty for no filter', () => {
        expect(registerFilterChips({}, CONTEXT)).toEqual([]);
    });

    it('makes one chip per dimension, in the order the row shows them', () => {
        const filter: RegisterFilterArgs = {
            securityIds: ['sec-1'], tags: ['alpha'], categoryIds: ['cat-1'],
            amountMin: 5, dateFrom: '2026-01-01', search: 'split',
        };

        expect(registerFilterChips(filter, CONTEXT)).toEqual([
            { dim: 'search', label: '"split"' },
            { dim: 'dateFrom', label: '2026-01-01 – …' },
            { dim: 'amountMin', label: `Amount: ${formatCurrency(5, 'USD')} – ∞` },
            { dim: 'categoryIds', label: 'Category: Income / Dividends' },
            { dim: 'tags', label: 'Tag: alpha' },
            { dim: 'securityIds', label: 'Security: IDX' },
        ]);
    });

    it('holds a list dimension in one chip: the caption plural for several, the values in the order picked', () => {
        const chips = registerFilterChips({
            categoryIds: ['cat-2', 'cat-1'], tags: ['b', 'a'], securityIds: ['sec-2', 'sec-1'],
        }, CONTEXT);

        expect(chips).toEqual([
            { dim: 'categoryIds', label: 'Categories: Fees, Income / Dividends' },
            { dim: 'tags', label: 'Tags: b, a' },
            { dim: 'securityIds', label: 'Securities: Bond Fund, IDX' },
        ]);
    });

    it('names an unknown counterparty and a deleted security by a placeholder, never the id', () => {
        const chips = registerFilterChips({ categoryIds: ['gone'], securityIds: ['gone'] }, CONTEXT);

        expect(chips.map((c) => c.label)).toEqual(['Category: Unknown category', 'Security: (no longer exists)']);
    });

    it('names the counterparty for the register it is on', () => {
        const chips = registerFilterChips({ categoryIds: ['cat-2'] }, { ...CONTEXT, counterpartyKind: 'account' });

        expect(chips).toEqual([{ dim: 'categoryIds', label: 'Account: Fees' }]);
    });

    it.each(MATRIX)('prints an amount range\'s bounds at the currency\'s places: %s', (_, p, currency) => {
        const bound = Number(p.buyPrice);
        const chips = registerFilterChips(
            { amountMin: bound, amountMax: bound * Number(p.quantity) },
            { ...CONTEXT, currency },
        );

        expect(chips).toEqual([{
            dim: 'amountMin',
            label: `Amount: ${formatCurrency(bound, currency)} – ${formatCurrency(bound * Number(p.quantity), currency)}`,
        }]);
    });

    it('prints the bounds as typed, with no symbol, on a register with no currency', () => {
        const chips = registerFilterChips({ amountMax: 12.5 }, { ...CONTEXT, currency: null });

        expect(chips).toEqual([{ dim: 'amountMin', label: 'Amount: 0 – 12.5' }]);
    });
});

describe('clearing', () => {
    const FILTER: RegisterFilterArgs = {
        search: 'q', dateFrom: '2026-01-01', dateTo: '2026-02-01', amountMin: 1, amountMax: 2,
        categoryIds: ['a'], tags: ['x'], securityIds: ['s'], includeSubcategories: true,
    };

    it('takes a range\'s two bounds off together', () => {
        expect(clearChipPatch(FILTER, 'dateFrom')).toMatchObject({ dateFrom: undefined, dateTo: undefined, search: 'q' });
        expect(clearChipPatch(FILTER, 'amountMin')).toMatchObject({ amountMin: undefined, amountMax: undefined, tags: ['x'] });
    });

    it('takes any other dimension off alone', () => {
        const next = clearChipPatch(FILTER, 'tags');

        expect(next).toMatchObject({ tags: undefined, categoryIds: ['a'], securityIds: ['s'], search: 'q' });
        expect(clearChipPatch(FILTER, 'search').search).toBeUndefined();
    });

    it('does not change the filter it was handed', () => {
        clearChipPatch(FILTER, 'tags');

        expect(FILTER.tags).toEqual(['x']);
    });

    it('clears every user dimension and leaves nothing, the scope included, to be re-read', () => {
        expect(clearedFilter()).toEqual({});
    });
});

describe('the pickers\' rows and names', () => {
    it('lists tags by name, sorted, a row\'s id being the name', () => {
        const tags = [{ name: 'beta' }, { name: 'alpha' }, { name: 'Gamma' }] as TagDto[];

        expect(tagNameOptions(tags)).toEqual([
            { id: 'alpha', label: 'alpha' },
            { id: 'beta', label: 'beta' },
            { id: 'Gamma', label: 'Gamma' },
        ]);
    });

    it('does not sort the list it was handed', () => {
        const tags = [{ name: 'b' }, { name: 'a' }] as TagDto[];

        tagNameOptions(tags);

        expect(tags.map((t) => t.name)).toEqual(['b', 'a']);
    });

    it('names a counterparty by its option, else Unknown category or Unknown account', () => {
        const options = [{ id: 'cat-1', label: 'Dividends' }];

        expect(counterpartyNamer(options, 'category')('cat-1')).toBe('Dividends');
        expect(counterpartyNamer(options, 'category')('gone')).toBe('Unknown category');
        expect(counterpartyNamer(options, 'account')('gone')).toBe('Unknown account');
    });

    it('names a security by its ticker, else its name, else a placeholder', () => {
        const name = securityNamer(SECURITIES);

        expect(name('sec-1')).toBe('IDX');
        expect(name('sec-2')).toBe('Bond Fund');
        expect(name('gone')).toBe('(no longer exists)');
        expect(securityNamer(undefined)('sec-1')).toBe('(no longer exists)');
    });
});

describe('what an edit of the filter comes to', () => {
    it('hands up the filter with the patch, and nothing when the patch changes nothing', () => {
        const filter: RegisterFilterArgs = { dateFrom: '2026-01-01', tags: ['a'] };

        expect(patchedFilter(filter, { dateTo: '2026-02-01' })).toEqual({
            dateFrom: '2026-01-01', dateTo: '2026-02-01', tags: ['a'],
        });
        expect(patchedFilter(filter, { dateFrom: '2026-01-01' })).toBeNull();
        expect(patchedFilter(filter, { tags: ['a'] })).toBeNull();
        expect(patchedFilter(filter, { dateTo: undefined })).toBeNull();
    });

    it('does not change the filter it was handed', () => {
        const filter: RegisterFilterArgs = { tags: ['a'] };

        patchedFilter(filter, { tags: ['b'] });

        expect(filter).toEqual({ tags: ['a'] });
    });

    it('takes no ids as no filter, never an empty list, and copies the ids it keeps', () => {
        const ids = ['x', 'y'];

        expect(idsOrNone([])).toBeUndefined();
        expect(idsOrNone(ids)).toEqual(['x', 'y']);
        expect(idsOrNone(ids)).not.toBe(ids);
    });

    it.each(MATRIX)('reads an amount bound as typed, exactly: %s', (_, p, currency) => {
        const cost = String(Number(p.quantity) * Number(p.buyPrice));
        const places = SHAPE_CURRENCIES[currency];
        const typed = Number(cost).toFixed(places);

        expect(amountBoundOf(typed)).toBe(Number(typed));
        expect(amountBoundOf(`-${typed}`)).toBe(-Number(typed));
    });

    it('reads an empty, blank or unreadable amount as no bound, and zero as a bound', () => {
        expect(amountBoundOf('')).toBeUndefined();
        expect(amountBoundOf('   ')).toBeUndefined();
        expect(amountBoundOf('abc')).toBeUndefined();
        expect(amountBoundOf('0')).toBe(0);
        expect(amountBoundOf('0.00')).toBe(0);
    });
});
