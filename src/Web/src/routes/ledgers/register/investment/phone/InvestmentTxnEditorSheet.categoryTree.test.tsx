import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { AccountSummary, LedgerInvestmentAction } from '@/lib/types';

import { brokerage, draftOf, installEditorHarness, mountEditor, stubbed } from './editorSheetFixtures';

/**
 * Nested categories in the phone's account and category sheet: a child steps in under its
 * parent in the category groups, a pinned Frequent row (flat on purpose) prints its path with
 * the parent muted, and a path search (a trailing slash lists a subtree) keeps the tree. The rows are `buildAccountCategoryRows`'s,
 * the desktop list's. Mocked at `fetch`; every name is synthetic.
 */

installEditorHarness();

const CHECKING_ID = '00000000-0000-0000-0000-000000000301';
const PARENT_ID = '00000000-0000-0000-0000-000000000410';
const DIVIDENDS_ID = '00000000-0000-0000-0000-000000000411';
const INTEREST_ID = '00000000-0000-0000-0000-000000000412';

const account = (id: string, name: string, accountType: string, over: Partial<AccountSummary> = {}): AccountSummary => ({
    ...brokerage('USD'), id, name, accountType: accountType as AccountSummary['accountType'], ...over,
});

const ACCOUNTS: AccountSummary[] = [
    brokerage('USD'),
    account(CHECKING_ID, 'Checking A', 'bank'),
    account(PARENT_ID, 'Investment income', 'category', { categoryKind: 'income' }),
    account(DIVIDENDS_ID, 'Dividends', 'category', { categoryKind: 'income', parentId: PARENT_ID }),
    account(INTEREST_ID, 'Interest', 'category', { categoryKind: 'income', parentId: PARENT_ID }),
];

const sheet = () => screen.getByRole('dialog', { name: 'New investment transaction' });

async function openTransfer(action: LedgerInvestmentAction = 'transfer') {
    mountEditor('phone', 'USD', {
        accounts: ACCOUNTS,
        mode: { kind: 'new', initialDraft: draftOf(action, { securityId: null, amount: 100 }), onCreated: vi.fn() },
    });
    await userEvent.click(within(sheet()).getByRole('button', { name: /^Transfer to \/ from/ }));
    return screen.findByRole('dialog', { name: 'Transfer to / from' });
}

const rowOf = (picker: HTMLElement, name: string) => within(picker).getByRole('button', { name: new RegExp(`^${name}$`) });

describe('nested categories in the account and category sheet', () => {
    it('steps a child in under its parent, which stands at the margin', async () => {
        const picker = await openTransfer();

        const parent = rowOf(picker, 'Investment income');
        const child = rowOf(picker, 'Dividends');
        expect(parent.style.paddingLeft).toBe('1rem');
        expect(child.style.paddingLeft).toBe('2rem');
        expect(rowOf(picker, 'Interest').style.paddingLeft).toBe('2rem');
        // The child prints its own name; the indent is the parent.
        expect(child).not.toHaveTextContent('Investment income');
        // Parent first, children after it, in one group.
        const order = within(picker).getAllByRole('button', { name: /^(Investment income|Dividends|Interest)$/ });
        expect(order.map((b) => b.textContent)).toEqual(['Investment income', 'Dividends', 'Interest']);
    });

    it('prints a pinned Frequent child as its path with the parent muted, flat', async () => {
        stubbed().on('GET', /\/frequent-counterparties$/, {
            accounts: [],
            categories: [{ id: DIVIDENDS_ID, name: 'Dividends', accountType: 'category', categoryKind: 'income', useCount: 4 }],
        });
        const picker = await openTransfer();

        const pinned = await waitFor(() => {
            const rows = within(picker).getAllByRole('button', { name: /Investment income\/Dividends/ });
            expect(rows).toHaveLength(1);
            return rows[0]!;
        });
        expect(pinned.style.paddingLeft).toBe('1rem');
        const ancestors = within(pinned).getByText('Investment income/');
        expect(ancestors).toHaveClass('text-text-muted');
        // Not set heavier than the name it leads to: the sheet prints no row at a stronger weight.
        expect(ancestors).not.toHaveClass('font-medium');
        expect(within(pinned).getByText('Dividends')).not.toHaveClass('text-text-muted');
        expect(within(pinned).getByText('Income')).toBeInTheDocument();
        // Under Frequent as well as in its tree, so the hierarchy stays whole.
        expect(rowOf(picker, 'Dividends').style.paddingLeft).toBe('2rem');
    });

    it('lists a subtree for a path with a trailing slash, and nothing outside it', async () => {
        const picker = await openTransfer();

        await userEvent.type(within(picker).getByRole('searchbox'), 'Investment income/');

        expect(rowOf(picker, 'Dividends')).toBeInTheDocument();
        expect(rowOf(picker, 'Interest')).toBeInTheDocument();
        expect(within(picker).queryByRole('button', { name: /Checking A/ })).not.toBeInTheDocument();
    });
});
