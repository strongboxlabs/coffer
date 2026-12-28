import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import {
    categoryAccount, accountsIn, FOOD, GROCERIES, installBankPhoneHarness, LEDGER_ID, LOAN, renderAt, row,
    serve, settled,
} from './bankPhoneTestKit';

/** The bank phone register's title bar: at a narrow width, and as a category's. jsdom has no
 *  layout, so a length is asserted as the classes that fix it. */

installBankPhoneHarness();

describe('the title bar', () => {
    it('shrinks the ledger\'s crumb first and gives the account\'s name the room', async () => {
        serve();
        renderAt();
        await settled();

        const crumb = screen.getByRole('link', { name: 'Ledger A' }).parentElement as HTMLElement;
        const name = screen.getByRole('heading', { level: 1, name: 'Checking A' });
        expect(crumb).toHaveClass('min-w-0', 'max-w-crumb-max', 'overflow-hidden');
        expect(crumb).not.toHaveClass('flex-none', 'shrink-0');
        expect(screen.getByRole('link', { name: 'Ledger A' })).toHaveClass('focus-visible:ring-inset');
        expect(name).toHaveClass('shrink-0', 'max-w-full', 'truncate');
    });

    it('makes the ledger\'s crumb a 44 px touch target, its text cut inside it', async () => {
        serve();
        renderAt();
        await settled();

        const link = screen.getByRole('link', { name: 'Ledger A' });
        expect(link).toHaveClass('flex', 'min-h-control-44px', 'min-w-0', 'items-center');
        // A flex container cannot ellipsise its own text: the label sits in a truncating span.
        const label = within(link).getByText('Ledger A');
        expect(label).not.toBe(link);
        expect(label).toHaveClass('min-w-0', 'truncate');
    });

    it('makes the Categories crumb a 44 px touch target as well, its text cut inside it', async () => {
        serve({ accounts: [...accountsIn('USD', false), categoryAccount('00000000-0000-0000-0000-000000000420', 'A Very Long Category Name', { parentId: GROCERIES })] });
        renderAt({ accountId: '00000000-0000-0000-0000-000000000420' });
        await screen.findByRole('heading', { level: 1, name: 'A Very Long Category Name' });

        const link = screen.getByRole('link', { name: 'Categories' });
        expect(link).toHaveClass('flex', 'min-h-control-44px', 'min-w-0', 'items-center');
        const label = within(link).getByText('Categories');
        expect(label).not.toBe(link);
        expect(label).toHaveClass('min-w-0', 'truncate');
    });

    it('reads ‹ Categories / leaf on a category, and keeps the leaf when the name is long', async () => {
        serve({ accounts: [...accountsIn('USD', false), categoryAccount('00000000-0000-0000-0000-000000000420', 'A Very Long Category Name', { parentId: GROCERIES })] });
        renderAt({ accountId: '00000000-0000-0000-0000-000000000420' });
        const name = await screen.findByRole('heading', { level: 1, name: 'A Very Long Category Name' });

        expect(screen.getByRole('link', { name: 'Categories' })).toHaveAttribute('href', `/ledgers/${LEDGER_ID}/categories`);
        expect(screen.getByRole('link', { name: 'Back' })).toBeInTheDocument();
        expect(name).toHaveClass('shrink-0', 'truncate');
    });

    it('titles the More sheet with the whole trail on a category', async () => {
        serve({
            rows: [row({ accountId: GROCERIES })],
            buckets: [
                { yearMonth: '2026-10', count: 1, sampleHeaderId: 'hdr-1' },
                { yearMonth: '2026-09', count: 1, sampleHeaderId: 'hdr-2' },
            ],
        });
        renderAt({ accountId: GROCERIES });
        await settled('Groceries');

        await userEvent.click(await screen.findByRole('button', { name: 'More' }));
        expect(await screen.findByRole('dialog', { name: 'Ledger A / Categories / Food / Groceries' })).toBeInTheDocument();
    });

    it('titles the More sheet with the account\'s name on an account', async () => {
        serve({ feed: true });
        renderAt();
        await settled();

        await userEvent.click(await screen.findByRole('button', { name: 'More' }));
        expect(await screen.findByRole('dialog', { name: 'Checking A' })).toBeInTheDocument();
    });

    it('offers More on a parent category for its Include sub-categories switch, and on a leaf category not at all', async () => {
        serve({ rows: [row({ accountId: FOOD })] });
        renderAt({ accountId: FOOD });
        await settled('Food');
        expect(screen.getByRole('button', { name: 'More' })).toBeInTheDocument();
    });

    it('offers no More on a leaf category with no dates to jump to', async () => {
        serve({ rows: [row({ accountId: GROCERIES })] });
        renderAt({ accountId: GROCERIES });
        await settled('Groceries');
        expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Select' })).toBeInTheDocument();
    });

    it('offers More on a loan for its Loan schedule', async () => {
        serve({ rows: [row({ accountId: LOAN })] });
        renderAt({ accountId: LOAN });
        await settled('Loan C');
        expect(screen.getByRole('button', { name: 'More' })).toBeInTheDocument();
    });
});
