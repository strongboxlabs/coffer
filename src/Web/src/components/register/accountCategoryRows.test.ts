import { describe, expect, it } from 'vitest';
import type { AccountSummary, FrequentCounterpartiesResponse } from '@/lib/types';
import {
    accountCategoryQualifier,
    accountRowLabelParts,
    buildAccountCategoryRows,
    type AccountCategoryDomain,
    type AccountCategoryRow,
} from './accountCategoryRows';

/**
 * The row model behind the account/category combobox and the phone sheet:
 * grouping, Frequent pinning and de-duplication, the domain filter, and the
 * path-aware filter. Every name is synthetic.
 */

function account(
    id: string,
    name: string,
    accountType: string,
    over: Partial<AccountSummary> = {},
): AccountSummary {
    return {
        id, name, ledgerId: 'ledger', parentId: null, accountType, categoryKind: null,
        currencyCode: 'USD', isActive: true, isSystem: false, feedConnectionId: null,
        needsReviewCount: 0, holdingsAccountId: null, version: 1, isTradeCommission: false,
        ...over,
    } as AccountSummary;
}

const category = (id: string, name: string, kind: string, parentId: string | null = null) =>
    account(id, name, 'category', { categoryKind: kind as AccountSummary['categoryKind'], parentId });

const ACCOUNTS: AccountSummary[] = [
    account('bank-b', 'Bank B', 'bank'),
    account('bank-a', 'Bank A', 'bank'),
    account('card-a', 'Card A', 'credit_card'),
    account('inv-a', 'Brokerage A', 'investment'),
    category('inc', 'Salary', 'income'),
    category('bills', 'Bills', 'expense'),
    category('bills-power', 'Power', 'expense', 'bills'),
    category('bills-water', 'Water', 'expense', 'bills'),
    category('food', 'Food', 'expense'),
    category('adj', 'Rounding', 'adjustment'),
];

const byId = new Map(ACCOUNTS.map((a) => [a.id, a]));

function rows(over: {
    eligible?: readonly AccountSummary[];
    frequent?: FrequentCounterpartiesResponse | null;
    domain?: AccountCategoryDomain;
    filterText?: string;
} = {}): AccountCategoryRow[] {
    return buildAccountCategoryRows({
        eligible: over.eligible ?? ACCOUNTS,
        byId,
        frequent: over.frequent,
        domain: over.domain ?? 'all',
        filterText: over.filterText ?? '',
    });
}

/** Headers as `# label`, items as their account name indented by depth. */
function outline(list: readonly AccountCategoryRow[]): string[] {
    return list.map((r) => (r.kind === 'header' ? `# ${r.label}` : `${'  '.repeat(r.depth)}${r.account.name}`));
}

const frequentOf = (accountIds: string[], categoryIds: string[]): FrequentCounterpartiesResponse => ({
    accounts: accountIds.map((id) => ({ id, name: id, accountType: 'bank', categoryKind: null, useCount: 1 })),
    categories: categoryIds.map((id) => ({ id, name: id, accountType: 'category', categoryKind: 'expense', useCount: 1 })),
});

describe('buildAccountCategoryRows', () => {
    it('lists account-type groups in the shared order (names sorted), then category trees by kind', () => {
        expect(outline(rows())).toEqual([
            '# Bank', 'Bank A', 'Bank B',
            '# Credit card', 'Card A',
            '# Investment', 'Brokerage A',
            '# Income', 'Salary',
            '# Expense', 'Bills', '  Power', '  Water', 'Food',
            '# Adjustment', 'Rounding',
        ]);
    });

    it('pins Frequent first, and a pinned account is not repeated in its type group', () => {
        const list = rows({ frequent: frequentOf(['bank-b'], ['food']) });

        expect(outline(list).slice(0, 4)).toEqual(['# Frequent', 'Bank B', 'Food', '# Bank']);
        // The account appears once; the category still sits in its tree, so the hierarchy is whole.
        expect(outline(list).filter((l) => l === 'Bank B')).toHaveLength(1);
        expect(outline(list).filter((l) => l === 'Food')).toHaveLength(2);
    });

    it('lists a Frequent entry once however often the response names it', () => {
        const list = rows({ frequent: frequentOf(['bank-a', 'bank-a'], []) });

        expect(list.filter((r) => r.kind === 'item' && r.key === 'freq:bank-a')).toHaveLength(1);
    });

    it('does not pin an entry the caller does not offer', () => {
        const list = rows({
            eligible: ACCOUNTS.filter((a) => a.id !== 'bank-b'),
            frequent: frequentOf(['bank-b'], []),
        });

        expect(outline(list)).not.toContain('# Frequent');
        expect(outline(list)).not.toContain('Bank B');
    });

    it('shows only accounts, or only categories, by domain, and pins only that domain', () => {
        const frequent = frequentOf(['bank-b'], ['food']);

        expect(outline(rows({ domain: 'accounts', frequent }))).toEqual([
            '# Frequent', 'Bank B',
            '# Bank', 'Bank A',
            '# Credit card', 'Card A',
            '# Investment', 'Brokerage A',
        ]);
        expect(outline(rows({ domain: 'categories', frequent }))).toEqual([
            '# Frequent', 'Food',
            '# Income', 'Salary',
            '# Expense', 'Bills', '  Power', '  Water', 'Food',
            '# Adjustment', 'Rounding',
        ]);
    });

    it('narrows accounts by name substring, case-blind', () => {
        expect(outline(rows({ filterText: 'bank a' }))).toEqual(['# Bank', 'Bank A']);
    });

    it('narrows categories by path: a run of segments, a trailing slash for a subtree', () => {
        expect(outline(rows({ domain: 'categories', filterText: 'Bills/Po' }))).toEqual([
            '# Expense', 'Bills', '  Power',
        ]);
        expect(outline(rows({ domain: 'categories', filterText: 'Bills/' }))).toEqual([
            '# Expense', 'Bills', '  Power', '  Water',
        ]);
    });

    it('lists nothing when nothing matches, and nothing at all for an empty eligible set', () => {
        expect(rows({ filterText: 'no such entry' })).toEqual([]);
        expect(rows({ eligible: [] })).toEqual([]);
    });

    it('gives each item a stable key and a qualifier on flat rows only', () => {
        const items = rows({ frequent: frequentOf(['bank-a'], ['food']) })
            .filter((r): r is Extract<AccountCategoryRow, { kind: 'item' }> => r.kind === 'item');

        expect(items.map((r) => r.key)).toEqual([
            'freq:bank-a', 'freq:food',
            'acct:bank-b', 'acct:card-a', 'acct:inv-a',
            'cat:inc', 'cat:bills', 'cat:bills-power', 'cat:bills-water', 'cat:food', 'cat:adj',
        ]);
        expect(new Set(items.map((r) => r.key)).size).toBe(items.length);
        expect(items.find((r) => r.key === 'freq:bank-a')!.qualifier).toBe('Bank');
        expect(items.find((r) => r.key === 'freq:food')!.qualifier).toBe('Expense');
        expect(items.find((r) => r.key === 'acct:card-a')!.qualifier).toBe('Credit card');
        expect(items.find((r) => r.key === 'cat:bills')!.qualifier).toBeNull();
    });

    it('puts a category of a kind this build has no name for under Other, never drops it', () => {
        const odd = category('odd', 'Unclassified', 'something-new');
        const list = buildAccountCategoryRows({
            eligible: [odd], byId: new Map([['odd', odd]]), domain: 'all', filterText: '',
        });

        expect(outline(list)).toEqual(['# Other', 'Unclassified']);
    });

    it('roots a category whose parent is not offered at the top of its kind', () => {
        const eligible = ACCOUNTS.filter((a) => a.id !== 'bills');

        expect(outline(rows({ eligible, domain: 'categories' }))).toEqual([
            '# Income', 'Salary',
            '# Expense', 'Food', 'Power', 'Water',
            '# Adjustment', 'Rounding',
        ]);
    });
});

describe('accountRowLabelParts', () => {
    it('leaves a row whose place in the list already says its ancestry bare', () => {
        expect(accountRowLabelParts(account('bank-a', 'Bank A', 'bank'), 0, 'Bank A'))
            .toEqual({ ancestors: null, leaf: 'Bank A' });
        // A nested category: the indentation is the answer.
        expect(accountRowLabelParts(category('bills-power', 'Power', 'expense', 'bills'), 1, 'Bills/Power'))
            .toEqual({ ancestors: null, leaf: 'Power' });
        // A category with no parent stands alone at the top.
        expect(accountRowLabelParts(category('food', 'Food', 'expense'), 0, 'Food'))
            .toEqual({ ancestors: null, leaf: 'Food' });
    });

    it('says the ancestry in words where the depth hides it', () => {
        expect(accountRowLabelParts(category('bills-power', 'Power', 'expense', 'bills'), 0, 'Bills/Power'))
            .toEqual({ ancestors: 'Bills/', leaf: 'Power' });
    });

    it('cuts the path where the leaf begins when the name holds the separator itself', () => {
        expect(accountRowLabelParts(category('c', 'Fees/Misc', 'expense', 'bills'), 0, 'Bills/Fees/Misc'))
            .toEqual({ ancestors: 'Bills/', leaf: 'Fees/Misc' });
    });

    it('has no ancestors to name when the path is the name alone', () => {
        expect(accountRowLabelParts(category('c', 'Power', 'expense', 'bills'), 0, 'Power'))
            .toEqual({ ancestors: '', leaf: 'Power' });
    });
});

describe('accountCategoryQualifier', () => {
    it.each([
        [category('c1', 'A', 'income'), 'Income'],
        [category('c2', 'B', 'expense'), 'Expense'],
        [category('c3', 'C', 'adjustment'), 'Adjustment'],
        [category('c4', 'D', 'other-kind'), 'Category'],
        [account('a1', 'E', 'credit_card'), 'Credit card'],
        [account('a2', 'F', 'bank'), 'Bank'],
    ])('%#: names the kind of a category and the type of an account', (a, expected) => {
        expect(accountCategoryQualifier(a)).toBe(expected);
    });
});
