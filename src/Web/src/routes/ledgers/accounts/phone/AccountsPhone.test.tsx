import { describe, expect, it } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem } from '@/lib/annotations/fetchStub';
import { pressBack } from '@/components/ui/sheetHistoryTestKit';

import {
    ROUTES, SAMPLE, acct, balancesFor, currentStub, installAccountsPhoneHarness, renderAccounts, serve, settledPhone,
} from './accountsPhoneTestKit';

installAccountsPhoneHarness();

/** The card whose open target is named `name`: the card is the target's nearest bordered box. */
function cardOf(name: string): HTMLElement {
    const target = screen.getByRole('button', { name });
    return target.closest('.border') as HTMLElement;
}

describe('AccountsPhone: the list', () => {
    it('draws the groups in the desktop order and words, each with its count, and no totals', async () => {
        serve();
        renderAccounts('phone');
        await settledPhone();

        const headings = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
        // The inactive account is hidden, the system one is listed; Liabilities has none and is not drawn.
        expect(headings).toEqual(['Banking(2)', 'Credit cards(1)', 'Investments(1)', 'Assets(1)', 'Loans(1)']);
        expect(screen.queryByText('Account Old')).toBeNull();
        expect(screen.queryByText('Category A')).toBeNull();
    });

    it('draws a card in two lines: the name and balance, then the institution, currency and review pill', async () => {
        serve();
        renderAccounts('phone');
        await settledPhone();

        const card = cardOf('Checking A');
        expect(within(card).getByText('$1,234.56')).toBeInTheDocument();
        expect(within(card).getByText('Bank A · USD')).toBeInTheDocument();
        expect(within(card).getByText('3 to review')).toBeInTheDocument();
        expect(card.className).toContain('min-h-fixed-64px');
        // The balance is never red, whatever its sign.
        expect(within(card).getByText('$1,234.56').className).not.toContain('text-state-danger');
    });

    it('draws no balance until the Overview read answers, and none for an account it does not carry', async () => {
        serve({ groups: [] });
        renderAccounts('phone');
        await settledPhone();

        const card = cardOf('Checking A');

        expect(within(card).getByText('Bank A · USD')).toBeInTheDocument();
        expect(within(card).queryByText(/\$/)).toBeNull();
    });

    it('marks an inactive account when inactive accounts are shown, and strikes its name through', async () => {
        serve();
        renderAccounts('phone');
        await settledPhone();
        await userEvent.click(screen.getByRole('checkbox', { name: 'Show inactive' }));

        const target = await screen.findByRole('button', { name: 'Account Old' });
        expect(target.className).toContain('line-through');
        expect(within(cardOf('Account Old')).getByText('Inactive')).toBeInTheDocument();
    });

    it('opens the account register on a tap of the card', async () => {
        serve();
        renderAccounts('phone');
        await settledPhone();
        await userEvent.click(screen.getByRole('button', { name: 'Savings A' }));

        expect(await screen.findByText('register page')).toBeInTheDocument();
    });

    it('opens the "no rate" sheet from a balance that needs a rate, and not the register', async () => {
        const missing = [{ fromCurrency: 'EUR', toCurrency: 'USD', onOrBefore: '2026-12-24' }];
        const groups = balancesFor(SAMPLE);
        groups[0]!.accounts[0] = { ...groups[0]!.accounts[0]!, balance: null, rateUnavailable: missing as never };
        serve({ groups });
        renderAccounts('phone');
        await settledPhone();
        await userEvent.click(within(cardOf('Checking A')).getByRole('button', { name: 'no rate' }));

        expect(await screen.findByRole('dialog', { name: 'No rate' })).toBeInTheDocument();
        expect(screen.queryByText('register page')).toBeNull();
    });
});

describe('AccountsPhone: the actions', () => {
    it('opens the desktop menu\'s items in a sheet from the kebab, and Edit opens the editor sheet', async () => {
        serve();
        renderAccounts('phone');
        await settledPhone();
        await userEvent.click(screen.getByRole('button', { name: 'Actions for Savings A' }));

        const sheet = await screen.findByRole('dialog', { name: 'Savings A' });
        expect(within(sheet).getAllByRole('button').map((b) => b.textContent)).toEqual(
            expect.arrayContaining(['Open register', 'Edit…', 'Deactivate']),
        );
        await userEvent.click(within(sheet).getByRole('button', { name: 'Edit…' }));

        expect(await screen.findByRole('heading', { name: 'Edit Savings A' })).toBeInTheDocument();
    });

    it('asks before deactivating, in a sheet with a grab bar, and sends the version the row held', async () => {
        const stub = serve();
        stub.on('PATCH', /\/accounts\/b2\/active$/, { ...acct('b2'), isActive: false });
        renderAccounts('phone');
        await settledPhone();
        await userEvent.click(screen.getByRole('button', { name: 'Actions for Savings A' }));
        await userEvent.click(await screen.findByRole('button', { name: 'Deactivate' }));

        const dialog = await screen.findByRole('dialog', { name: /Deactivate “Savings A”\?/ });
        expect(dialog.querySelector('[aria-hidden="true"].rounded-full.w-fixed-40px')).not.toBeNull();
        await userEvent.click(within(dialog).getByRole('button', { name: 'Deactivate' }));

        await waitFor(() => expect(stub.callsTo('PATCH', /\/accounts\/b2\/active$/)).toHaveLength(1));
        expect(stub.callsTo('PATCH', /\/accounts\/b2\/active$/)[0]!.body).toMatchObject({ active: false, version: 2 });
    });

    it('reactivates an inactive account at once, and says so on the page when the server refuses', async () => {
        const stub = serve();
        stub.on('PATCH', /\/accounts\/old\/active$/, problem(500, 'No.'));
        renderAccounts('phone');
        await settledPhone();
        await userEvent.click(screen.getByRole('checkbox', { name: 'Show inactive' }));
        await userEvent.click(await screen.findByRole('button', { name: 'Actions for Account Old' }));
        await userEvent.click(await screen.findByRole('button', { name: 'Reactivate' }));

        expect(await screen.findByRole('alert')).toHaveTextContent('No.');
    });

    it('has no kebab on a system account', async () => {
        serve();
        renderAccounts('phone');
        await settledPhone();

        expect(screen.getByRole('button', { name: 'Account Sys' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Actions for Account Sys' })).toBeNull();
    });

    it('attaches no context menu to a card: a long press or right-click opens nothing', async () => {
        serve();
        renderAccounts('phone');
        await settledPhone();
        // Not cancelled: a handler would have called preventDefault to open a menu of its own.
        expect(fireEvent.contextMenu(cardOf('Checking A'))).toBe(true);

        expect(screen.queryByRole('menu')).toBeNull();
        expect(screen.queryByRole('dialog')).toBeNull();
    });
});

describe('AccountsPhone: a viewer', () => {
    it('draws the cards and opens a register, with no pill and no kebab', async () => {
        serve({ role: 'viewer' });
        renderAccounts('phone');
        await settledPhone();

        // The role comes from its own read, after the cards: wait for it before the absences mean anything.
        expect(await screen.findByText('View only')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /New account/ })).toBeNull();
        expect(screen.queryByRole('button', { name: /^Actions for/ })).toBeNull();
        await userEvent.click(screen.getByRole('button', { name: 'Checking A' }));
        expect(await screen.findByText('register page')).toBeInTheDocument();
    });
});

describe('AccountsPhone: the other states', () => {
    it('holds six 64px skeleton cards and greys the controls while the list loads, with no tab counts', async () => {
        const stub = serve();
        let release: (v: unknown) => void = () => {};
        stub.on('GET', ROUTES.accounts, () => new Promise((resolve) => { release = resolve; }));
        // A count is drawn once its own read has answered, so the tags read is held as well.
        stub.on('GET', ROUTES.tags, () => new Promise(() => {}));
        renderAccounts('phone');

        const busy = await screen.findByLabelText('Loading accounts');
        expect(busy.getAttribute('aria-busy')).toBe('true');
        expect(busy.children).toHaveLength(6);
        expect([...busy.children].every((c) => c.className.includes('h-fixed-64px'))).toBe(true);
        expect(screen.getByRole('searchbox', { name: 'Search accounts' })).toHaveAttribute('aria-disabled', 'true');
        expect(screen.getByRole('checkbox', { name: 'Show inactive' })).toHaveAttribute('aria-disabled', 'true');
        const tabs = screen.getAllByRole('tab');
        expect(tabs.map((t) => t.textContent)).toEqual(['Accounts', 'Categories', 'Tags']);
        release([]);
    });

    it('says an empty ledger has none, with a 48px New account button and no floating pill', async () => {
        serve({ accounts: [] });
        renderAccounts('phone');

        expect(await screen.findByText('No accounts yet')).toBeInTheDocument();
        expect(screen.getByText('Add the bank, card, investment and loan accounts you want to track.')).toBeInTheDocument();
        const buttons = screen.getAllByRole('button', { name: 'New account' });
        expect(buttons).toHaveLength(1);
        expect(buttons[0]!.className).toContain('h-control-48px');
    });

    it('offers Clear search when a search matches nothing, and the list comes back', async () => {
        serve();
        renderAccounts('phone');
        await settledPhone();
        await userEvent.type(screen.getByRole('searchbox', { name: 'Search accounts' }), 'zzz');

        expect(await screen.findByText('Nothing matches “zzz”')).toBeInTheDocument();
        expect(screen.getByText('Check the spelling, or clear the search to see every account.')).toBeInTheDocument();
        const clear = screen.getByRole('button', { name: 'Clear search' });
        expect(clear.className).toContain('h-control-48px');
        await userEvent.click(clear);

        expect(await screen.findByText('Checking A')).toBeInTheDocument();
    });

    it('says the read failed with a 48px Try again, the controls off and no counts', async () => {
        const stub = serve();
        let healthy = false;
        stub.on('GET', ROUTES.accounts, () => (healthy ? SAMPLE : problem(500, 'Boom.')));
        renderAccounts('phone');

        expect(await screen.findByRole('alert')).toHaveTextContent(/Could not load accounts|Boom/);
        expect(screen.getByRole('searchbox', { name: 'Search accounts' })).toBeDisabled();
        const retry = screen.getByRole('button', { name: 'Try again' });
        expect(retry.className).toContain('h-control-48px');
        expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Accounts', 'Categories', 'Tags2']);
        healthy = true;
        await userEvent.click(retry);

        expect(await screen.findByText('Checking A')).toBeInTheDocument();
        expect(currentStub().unrouted).toEqual([]);
    });
});

describe('AccountsPhone: New account and the editor sheet', () => {
    it('draws New account as a floating pill at the least 44px, which opens an empty sheet', async () => {
        serve();
        renderAccounts('phone');
        await settledPhone();
        const pill = screen.getByRole('button', { name: /New account/ });

        expect(pill.className).toContain('h-control-48px');
        expect(pill.className).toContain('rounded-full');
        // It is seated in the frame's pill slot, over the scroll region and not inside it.
        expect(pill.closest('[role="region"]')).toBeNull();
        await userEvent.click(pill);

        expect(await screen.findByRole('heading', { name: 'New account' })).toBeInTheDocument();
        expect(screen.getByLabelText('Name')).toHaveValue('');
    });

    it('opens an account\'s sheet from ?edit=, and closing it clears the link and leaves the page', async () => {
        serve();
        renderAccounts('phone', { search: '?edit=b2' });

        const heading = await screen.findByRole('heading', { name: 'Edit Savings A' });
        expect(heading).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Close' }));

        await waitFor(() => expect(screen.queryByRole('heading', { name: 'Edit Savings A' })).toBeNull());
        expect(await screen.findByText('Checking A')).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Edit Savings A' })).toBeNull();
    });

    it('closes the ?edit= sheet on Back, takes one entry, and stays on the page', async () => {
        serve();
        renderAccounts('phone', { search: '?edit=b2' });
        await screen.findByRole('heading', { name: 'Edit Savings A' });

        await pressBack();

        await waitFor(() => expect(screen.queryByRole('heading', { name: 'Edit Savings A' })).toBeNull());
        expect(screen.getByRole('heading', { level: 1, name: 'Structure' })).toBeInTheDocument();
        expect(screen.getByText('Checking A')).toBeInTheDocument();
        expect(screen.queryByText('register page')).toBeNull();
        // The link is gone, so nothing reopens the sheet.
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(screen.queryByRole('heading', { name: 'Edit Savings A' })).toBeNull();
    });

    it.each([
        ['an id that names no account', 'nope', 'owner'],
        ['a system account', 'sys', 'owner'],
        ['a category, which this tab does not edit', 'cat', 'owner'],
        ['a viewer', 'b2', 'viewer'],
    ])('opens nothing for ?edit= naming %s', async (_what, id, role) => {
        serve({ role: role as 'owner' | 'viewer' });
        renderAccounts('phone', { search: `?edit=${id}` });

        // The anchor: the list with inactive accounts shown is drawn from the read the link looks the
        // account up in, so the lookup has answered by then.
        await userEvent.click(await screen.findByRole('checkbox', { name: 'Show inactive' }));
        expect(await screen.findByText('Account Old')).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: /^Edit / })).toBeNull();
    });
});

describe('AccountsPhone: a long ledger', () => {
    it('draws a thousand accounts through the windowed list, in order, with no bound on the count', async () => {
        const many = Array.from({ length: 1000 }, (_, i) =>
            acct(`m${i}`, { name: `Account ${String(i).padStart(4, '0')}`, institutionName: 'Bank A' }));
        serve({ accounts: many });
        renderAccounts('phone');
        await screen.findByText('Account 0000');

        // The test setup draws every row of a windowed list, so the whole run is the one the window holds.
        expect(screen.getAllByRole('button', { name: /^Account \d{4}$/ })).toHaveLength(1000);
        expect(screen.getByRole('heading', { level: 3, name: 'Banking(1000)' })).toBeInTheDocument();
    });
});

describe('AccountsPhone: the words are the desktop tab\'s', () => {
    /** The group headings and the names under them, as each layout draws the same ledger. */
    async function drawn(layout: 'desktop' | 'phone') {
        serve();
        renderAccounts(layout);
        await screen.findByText('Checking A');
        const headings = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent?.replace(/\s+/g, ''));
        const names = ['Checking A', 'Savings A', 'Card A', 'Brokerage A', 'Account Sys', 'Loan A'].map((n) => {
            const el = screen.getByText(n);
            return el.closest('li, .border')!.textContent!.includes('3 to review') ? `${n}:review` : n;
        });
        return { headings, names, review: screen.queryAllByText('3 to review').length };
    }

    it('names and counts the groups, and marks the review count, as the desktop tab does', async () => {
        const desktop = await drawn('desktop');
        cleanup();
        const phone = await drawn('phone');

        expect(phone).toEqual(desktop);
    });

    it('says the empty ledger\'s message and hint as the desktop does', async () => {
        serve({ accounts: [] });
        renderAccounts('desktop');
        const message = await screen.findByText('No accounts yet');
        const desktopHint = message.nextElementSibling!.textContent;
        cleanup();
        serve({ accounts: [] });
        renderAccounts('phone');
        const phoneMessage = await screen.findByText('No accounts yet');

        expect(phoneMessage.nextElementSibling!.textContent).toBe(desktopHint);
    });
});
