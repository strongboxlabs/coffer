import { createRef } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { RegisterFilterArgs } from '@/lib/api/register';
import type { AccountSummary, SecuritySummary } from '@/lib/types';

import { RegisterFilterChips, type RegisterFilterChipsProps } from './RegisterFilterChips';

/** The chips on a category register (no currency) unless a currency is named. */
function renderChips(filter: RegisterFilterArgs, currency: string | null = null) {
    const onChange = vi.fn();
    const search = createRef<HTMLInputElement>();
    render(
        <>
            <input ref={search} aria-label="Search" />
            <RegisterFilterChips filter={filter} onChange={onChange} accounts={[]} currency={currency} resultCount={3} fallbackFocusRef={search} />
        </>,
    );
    return { onChange };
}

describe('RegisterFilterChips: a host', () => {
    // Clear all and removing the last chip take the row away, and focus goes to
    // the host's fallback (ADR-0023 §L). A host that could leave it out would
    // leave focus on the page, so the type refuses one that does; the type
    // check of this file is the test. The other props are checked on their own
    // lines, so the only error the directive can absorb is the missing fallback.
    it('must say where focus goes when the row goes away', () => {
        const withoutFallback: Omit<RegisterFilterChipsProps, 'fallbackFocusRef'> = {
            filter: { tags: ['Tag A'] },
            onChange: () => {},
            accounts: [],
            currency: 'USD',
            resultCount: 3,
        };
        // @ts-expect-error fallbackFocusRef is required.
        const host: RegisterFilterChipsProps = withoutFallback;
        expect(host).toBe(withoutFallback);
    });
});

describe('RegisterFilterChips: the amount range', () => {
    it('names both bounds as typed, in no currency, on a category register whose rows need not share one (ADR-0114 D14)', () => {
        renderChips({ amountMin: 10, amountMax: 50 });

        expect(screen.getByRole('button', { name: /Amount: 10 – 50/ })).toBeInTheDocument();
        expect(screen.queryByText(/\$/)).toBeNull();
    });

    it('an open lower bound reads as zero', () => {
        renderChips({ amountMax: 50 });
        expect(screen.getByRole('button', { name: /Amount: 0 – 50/ })).toBeInTheDocument();
    });

    it('an open upper bound reads as unbounded', () => {
        renderChips({ amountMin: 10 });
        expect(screen.getByRole('button', { name: /Amount: 10 – ∞/ })).toBeInTheDocument();
    });

    it('removing the chip clears both bounds', () => {
        const { onChange } = renderChips({ amountMin: 10, amountMax: 50, tags: ['tag-a'] });

        fireEvent.click(screen.getByRole('button', { name: /Amount: 10 – 50/ }));

        expect(onChange).toHaveBeenCalledWith({ amountMin: undefined, amountMax: undefined, tags: ['tag-a'] });
    });
});

// A list dimension (counterparty, tag, security) is ONE chip with its values whole, the
// caption singular for one and plural for several, as the report's chips read; the chip
// removes the dimension, and the others stay.
describe('RegisterFilterChips: a dimension with several values', () => {
    const NAMES = Array.from({ length: 150 }, (_, i) => `Tag ${String(i).padStart(3, '0')}`);

    function account(id: string, name: string, over: Partial<AccountSummary> = {}): AccountSummary {
        return {
            id, ledgerId: 'l', parentId: null, name, accountType: 'category', categoryKind: 'expense',
            currencyCode: 'USD', isActive: true, isSystem: false, feedConnectionId: null,
            needsReviewCount: 0, holdingsAccountId: null, version: 1, isTradeCommission: false, ...over,
        };
    }
    const SECURITIES = [
        { id: 's1', ticker: 'AAA', name: 'Synthetic Fund A' },
        { id: 's2', ticker: null, name: 'Synthetic Fund B' },
    ] as SecuritySummary[];

    function renderWith(filter: RegisterFilterArgs, extra: Partial<RegisterFilterChipsProps> = {}) {
        const onChange = vi.fn();
        const search = createRef<HTMLInputElement>();
        render(
            <>
                <input ref={search} aria-label="Search" />
                <RegisterFilterChips
                    filter={filter} onChange={onChange} currency={null} resultCount={null} fallbackFocusRef={search}
                    accounts={[account('c1', 'Food'), account('c2', 'Fun', { parentId: 'c1' })]}
                    securities={SECURITIES}
                    {...extra}
                />
            </>,
        );
        return { onChange };
    }

    it('names every tag in one chip, plural for several and singular for one', () => {
        renderWith({ tags: ['Tag A', 'Tag B'] });
        expect(screen.getByRole('button', { name: 'Tags: Tag A, Tag B' })).toBeInTheDocument();
        cleanup();
        renderWith({ tags: ['Tag A'] });
        expect(screen.getByRole('button', { name: 'Tag: Tag A' })).toBeInTheDocument();
    });

    it('says all of 150 tags in the one chip', () => {
        renderWith({ tags: NAMES });
        const chip = screen.getByRole('button', { name: /^Tags: / });
        expect(chip.textContent).toContain(NAMES[0]);
        expect(chip.textContent).toContain(NAMES[149]);
        expect(screen.getAllByTitle('Remove filter')).toHaveLength(1);
    });

    it('reads categories by whole path and securities by ticker, else name', () => {
        renderWith({ categoryIds: ['c1', 'c2'], securityIds: ['s1', 's2'] });
        expect(screen.getByRole('button', { name: 'Categories: Food, Food/Fun' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Securities: AAA, Synthetic Fund B' })).toBeInTheDocument();
    });

    it('words the counterparty chip for accounts on a category register', () => {
        renderWith(
            { categoryIds: ['a1', 'a2'] },
            { counterpartyKind: 'account', accounts: [account('a1', 'Checking', { accountType: 'bank', categoryKind: null }), account('a2', 'Savings', { accountType: 'bank', categoryKind: null })] },
        );
        expect(screen.getByRole('button', { name: 'Accounts: Checking, Savings' })).toBeInTheDocument();
    });

    it('names an id the ledger no longer has, never the id', () => {
        renderWith({ categoryIds: ['gone-1'], securityIds: ['gone-2'] });
        expect(screen.getByRole('button', { name: 'Category: Unknown category' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Security: (no longer exists)' })).toBeInTheDocument();
    });

    it('removes the whole dimension and leaves the others', () => {
        const { onChange } = renderWith({ tags: ['Tag A', 'Tag B'], securityIds: ['s1'] });
        fireEvent.click(screen.getByRole('button', { name: 'Tags: Tag A, Tag B' }));
        expect(onChange).toHaveBeenCalledWith({ tags: undefined, securityIds: ['s1'] });
    });

    it('shows no chip for an empty list', () => {
        renderWith({ tags: [], securityIds: [], categoryIds: [], search: 'x' });
        // Anchored on the search chip, so the row is there and holds no list chip.
        expect(screen.getByRole('button', { name: '"x"' })).toBeInTheDocument();
        expect(screen.getAllByTitle('Remove filter')).toHaveLength(1);
    });
});
