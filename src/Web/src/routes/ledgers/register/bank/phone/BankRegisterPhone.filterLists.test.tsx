import { describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { CheckList } from '@/components/ui/CheckList';

import {
    accountsIn, categoryAccount, GROCERIES, installBankPhoneHarness, LONG_NAME, renderAt, row, serve, settled,
} from './bankPhoneTestKit';

/**
 * The lists inside the phone's Filter sheet on a bank register: a long name is cut inside its
 * row, a pill names what was picked, the footer says how many rows the search shows, and the
 * inactive categories (or closed accounts, on a category's register) are the sheet's to switch.
 * jsdom has no layout, so a length is asserted as the classes that fix it.
 */

installBankPhoneHarness();

const RETIRED = '00000000-0000-0000-0000-000000000411';
const LONG = '00000000-0000-0000-0000-000000000412';

const withExtraCategories = () => [
    ...accountsIn('USD', false),
    categoryAccount(LONG, LONG_NAME),
    categoryAccount(RETIRED, 'Retired Fees', { isActive: false }),
];

async function openCategories() {
    serve({ accounts: withExtraCategories() });
    renderAt();
    await settled();
    await userEvent.click(await screen.findByRole('button', { name: 'Filter' }));
    const sheet = await screen.findByRole('dialog', { name: 'Filter' });
    await userEvent.click(within(sheet).getByRole('button', { name: 'Categories' }));
    return screen.findByRole('dialog', { name: 'Categories' });
}

describe('the Filter sheet\'s lists', () => {
    it('cuts a long name inside its row and keeps the box its size', async () => {
        const list = await openCategories();

        const box = within(list).getByRole('checkbox', { name: new RegExp(LONG_NAME) });
        expect(box).toHaveClass('flex-none');
        const text = box.nextElementSibling as HTMLElement;
        expect(text).toHaveClass('min-w-0');
        expect(within(text).getByText(LONG_NAME)).toHaveClass('min-w-0', 'truncate');
    });

    it('names a picked category on its pill, and removes it from the pill', async () => {
        const list = await openCategories();

        await userEvent.click(within(list).getByRole('checkbox', { name: /Salary/ }));
        await userEvent.click(within(list).getByRole('button', { name: 'Back' }));

        const pills = await screen.findByRole('list', { name: 'Category' });
        expect(within(pills).getByText('Salary')).toBeInTheDocument();
        await userEvent.click(within(pills).getByRole('button', { name: 'Remove Salary' }));
        await waitFor(() => expect(screen.queryByRole('list', { name: 'Category' })).toBeNull());
    });

    it('prints the match count in the footer only while a filter applies', async () => {
        serve({ accounts: withExtraCategories() });
        renderAt();
        await settled();
        await userEvent.click(await screen.findByRole('button', { name: 'Filter' }));
        const sheet = await screen.findByRole('dialog', { name: 'Filter' });
        expect(within(sheet).queryByText(/\d+ matches?$/)).toBeNull();

        await userEvent.click(within(sheet).getByRole('button', { name: 'Categories' }));
        const list = await screen.findByRole('dialog', { name: 'Categories' });
        await userEvent.click(within(list).getByRole('checkbox', { name: /Salary/ }));
        expect(within(list).queryByText(/\d+ matches?$/)).toBeNull();
        await userEvent.click(within(list).getByRole('button', { name: 'Back' }));

        const first = await screen.findByRole('dialog', { name: 'Filter · 1' });
        await waitFor(() => expect(within(first).getByText(/\d+ matches?$/)).toBeInTheDocument());
    });
});

describe('the Filter sheet\'s list footer', () => {
    it('says how many rows the search shows, as the desktop list does', async () => {
        const list = await openCategories();
        const all = within(list).getAllByRole('checkbox').length;

        expect(within(list).getByRole('status')).toHaveTextContent(`${all} shown`);
        await userEvent.type(within(list).getByRole('searchbox'), 'salary');
        expect(within(list).getByRole('status')).toHaveTextContent('1 shown');
    });

    it('draws Select all and Clear as the desktop list does: a matching pair of accent text buttons', async () => {
        const list = await openCategories();
        const selectAll = within(list).getByRole('button', { name: 'Select all' });
        const clear = within(list).getByRole('button', { name: 'Clear' });

        const desktop = render(
            <CheckList label="Categories" options={[{ id: 'a', label: 'Alpha' }]} selected={[]} onChange={() => {}} />,
        );
        const inDesktop = within(desktop.container);
        await userEvent.click(inDesktop.getByRole('searchbox'));
        const desktopClasses = Array.from(inDesktop.getByRole('button', { name: 'Select all' }).classList);
        desktop.unmount();

        expect(clear.className).toBe(selectAll.className);
        for (const cls of desktopClasses.filter((c) => c !== 'text-xs')) expect(selectAll).toHaveClass(cls);
        expect(selectAll).toHaveClass('text-accent', 'min-h-control-44px', 'text-[0.8125rem]');
    });

    it('keeps Done, and takes the two buttons off while the search shows nothing', async () => {
        const list = await openCategories();

        await userEvent.type(within(list).getByRole('searchbox'), 'zzz');

        expect(within(list).getByRole('button', { name: 'Select all' })).toBeDisabled();
        expect(within(list).getByRole('button', { name: 'Clear' })).toBeDisabled();
        expect(within(list).getByRole('button', { name: 'Done' })).toBeEnabled();
    });
});

describe('the Filter sheet\'s inactive categories', () => {
    async function openFilter() {
        serve({ accounts: withExtraCategories() });
        renderAt();
        await settled();
        await userEvent.click(await screen.findByRole('button', { name: 'Filter' }));
        return screen.findByRole('dialog', { name: 'Filter' });
    }

    it('puts Show inactive categories on the first page, ticked, directly under the Categories row', async () => {
        const sheet = await openFilter();

        const box = within(sheet).getByRole('checkbox', { name: 'Show inactive categories' });
        expect(box).toBeChecked();
        const row = within(sheet).getByRole('button', { name: 'Categories' });
        expect(row.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        const tagsRow = within(sheet).getByRole('button', { name: 'Tags' });
        expect(box.compareDocumentPosition(tagsRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('lists an inactive category marked Inactive while ticked, and leaves it out once unticked', async () => {
        const sheet = await openFilter();

        await userEvent.click(within(sheet).getByRole('button', { name: 'Categories' }));
        let page = await screen.findByRole('dialog', { name: 'Categories' });
        expect(within(page).getByRole('checkbox', { name: /^Retired Fees\s*Inactive$/ })).toBeInTheDocument();
        await userEvent.click(within(page).getByRole('button', { name: 'Back' }));

        await userEvent.click(within(await screen.findByRole('dialog', { name: 'Filter' })).getByRole('checkbox', { name: 'Show inactive categories' }));
        await userEvent.click(screen.getByRole('button', { name: 'Categories' }));
        page = await screen.findByRole('dialog', { name: 'Categories' });
        expect(within(page).queryByRole('checkbox', { name: /Retired Fees/ })).toBeNull();
        expect(within(page).getByRole('checkbox', { name: /Salary/ })).toBeInTheDocument();
    });
});

describe('a category register\'s Filter sheet', () => {
    it('lists the paying accounts, with closed ones marked, and no categories', async () => {
        const closed = '00000000-0000-0000-0000-000000000413';
        serve({
            accounts: [
                ...accountsIn('USD', false),
                { ...accountsIn('USD', false)[0]!, id: closed, name: 'Old Checking', isActive: false },
            ],
            rows: [row({ accountId: GROCERIES })],
        });
        renderAt({ accountId: GROCERIES });
        await settled('Groceries');
        await userEvent.click(screen.getByRole('button', { name: 'Filter' }));
        const sheet = await screen.findByRole('dialog', { name: 'Filter' });

        expect(within(sheet).getByRole('checkbox', { name: 'Show closed accounts' })).toBeChecked();
        await userEvent.click(within(sheet).getByRole('button', { name: 'Accounts' }));
        const page = await screen.findByRole('dialog', { name: 'Accounts' });
        expect(within(page).getByRole('checkbox', { name: /Checking A/ })).toBeInTheDocument();
        expect(within(page).getByRole('checkbox', { name: /Savings A/ })).toBeInTheDocument();
        expect(within(page).queryByRole('checkbox', { name: /Salary/ })).toBeNull();
        expect(within(page).getByRole('checkbox', { name: /^Old Checking/ })).toBeInTheDocument();
        await userEvent.click(within(page).getByRole('button', { name: 'Back' }));

        // Unticked, the closed account leaves the list.
        await userEvent.click(within(await screen.findByRole('dialog', { name: 'Filter' })).getByRole('checkbox', { name: 'Show closed accounts' }));
        await userEvent.click(screen.getByRole('button', { name: 'Accounts' }));
        const again = await screen.findByRole('dialog', { name: 'Accounts' });
        expect(within(again).queryByRole('checkbox', { name: /^Old Checking/ })).toBeNull();
        expect(within(again).getByRole('checkbox', { name: /Checking A/ })).toBeInTheDocument();
    });
});
