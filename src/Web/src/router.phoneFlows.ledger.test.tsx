import { describe, expect, it } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';

import { writeLastLedgerId } from '@/lib/lastLedger';
import { DESKTOP, HANDSET } from '@/lib/layoutModeTestKit';

import { freshShell, here, installFlowsHarness, renderApp } from './router.phoneFlowsTestKit';

// The ledger-level flows through the app's own router (ADR-0135): Manage ledgers and its Go to sheet,
// the Moneydance import message, and the Structure tabs. Each flow also runs on a desktop window to
// prove the desktop drawing is unchanged. Mocked at `fetch`; every name is synthetic. No money is written.

installFlowsHarness();

const LEDGER_A = '00000000-0000-0000-0000-0000000000a1';
const LEDGER_LIST = [{ id: LEDGER_A, name: 'Ledger A', role: 'owner', currencyCode: 'USD' }];

function serveHub() {
    return freshShell()
        .on('GET', /^\/api\/ledgers$/, LEDGER_LIST)
        .on('GET', /^\/api\/ledgers\/demo\/job$/, undefined);
}

describe('Manage ledgers and its Go to sheet', () => {
    it('on a handset: the Go to sheet\'s "Manage ledgers…" closes both sheets and stays on the hub', async () => {
        writeLastLedgerId(LEDGER_A);
        const stub = serveHub();
        const { router, user } = renderApp('/', HANDSET);
        await screen.findByRole('region', { name: 'Manage ledgers' });
        await screen.findByText('Ledger A');
        // The hub's own entry, as the router numbers it: the sheets' entries are pushed above it.
        const before = (window.history.state as { __TSR_index?: number }).__TSR_index;
        expect(typeof before).toBe('number');

        await user.click(screen.getByRole('button', { name: 'Menu' }));
        const sheet = await screen.findByRole('dialog', { name: 'Go to' });
        await user.click(await within(sheet).findByRole('button', { name: 'Ledger Ledger A' }));
        const list = await screen.findByRole('dialog', { name: 'Ledger' });
        // Two sheets are open: two entries above the hub's own.
        await waitFor(() => expect((window.history.state as { __TSR_index?: number }).__TSR_index).toBe(before! + 2));
        const entries = window.history.length;

        await user.click(within(list).getByRole('link', { name: 'Manage ledgers…' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(here(router)).toBe('/');
        // The hub is not stacked on itself, and not left behind two stale sheet entries: the sheets'
        // own entries were given back, so the current entry is the hub's own and not a replaced sheet
        // entry two above it (a replace keeps the length, so the length alone would not tell).
        await waitFor(() => expect((window.history.state as { __TSR_index?: number }).__TSR_index).toBe(before));
        expect(window.history.length).toBe(entries);
        expect(screen.getByRole('region', { name: 'Manage ledgers' })).toBeInTheDocument();
        expect(stub.unrouted).toEqual([]);
    });

    it('on a desktop window: the hub is the desktop page, with no Menu button and no Go to sheet', async () => {
        serveHub();
        const { router } = renderApp('/', DESKTOP);

        expect(await screen.findByText(/Click into one to/)).toBeInTheDocument();
        await screen.findByText('Ledger A');
        expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
        expect(screen.queryByRole('region', { name: 'Manage ledgers' })).toBeNull();
        expect(here(router)).toBe('/');
    });
});

describe('Import from Moneydance', () => {
    it('on a handset: the hub\'s button opens the message page, and Back returns to the hub', async () => {
        serveHub();
        const { router, user } = renderApp('/', HANDSET);

        await user.click(await screen.findByRole('button', { name: 'Import from Moneydance' }));

        await waitFor(() => expect(here(router)).toBe('/imports/moneydance'));
        expect(await screen.findByRole('heading', { level: 1, name: 'Import from Moneydance' })).toBeInTheDocument();
        expect(screen.getByText('Import a Moneydance export on the desktop layout.')).toBeInTheDocument();
        // The wizard is not drawn: it has a file field, and the message page has none.
        expect(screen.queryByLabelText('Moneydance export (.json)')).toBeNull();

        await user.click(screen.getByRole('link', { name: 'Back' }));

        await waitFor(() => expect(here(router)).toBe('/'));
        expect(await screen.findByRole('region', { name: 'Manage ledgers' })).toBeInTheDocument();
    });

    it('on a desktop window: the hub\'s button opens the wizard', async () => {
        serveHub();
        const { router, user } = renderApp('/', DESKTOP);

        await user.click(await screen.findByRole('button', { name: 'Import from Moneydance' }));

        await waitFor(() => expect(here(router)).toBe('/imports/moneydance'));
        expect(await screen.findByRole('heading', { level: 1, name: 'New ledger from Moneydance' })).toBeInTheDocument();
        expect(screen.getByLabelText('Moneydance export (.json)')).toBeInTheDocument();
        expect(screen.queryByText('Import a Moneydance export on the desktop layout.')).toBeNull();
    });

    it('on a handset: an address typed straight to the page draws the message, not the wizard', async () => {
        serveHub();
        renderApp('/imports/moneydance', HANDSET);

        expect(await screen.findByText('Import a Moneydance export on the desktop layout.')).toBeInTheDocument();
        expect(screen.queryByLabelText('Moneydance export (.json)')).toBeNull();
    });
});

describe('Structure: switching tabs', () => {
    const ACCOUNTS = `/ledgers/${LEDGER_A}/accounts`;
    const CATEGORIES = `/ledgers/${LEDGER_A}/categories`;
    const TAGS = `/ledgers/${LEDGER_A}/tags`;

    /** Goes to the Accounts tab as a tap on a link would: started, then waited for at the address. */
    async function openStructure(router: ReturnType<typeof renderApp>['router']) {
        act(() => { void router.navigate({ href: ACCOUNTS }); });
        await waitFor(() => expect(here(router)).toBe(ACCOUNTS));
    }

    function serveStructure() {
        return serveHub()
            .on('GET', /\/tags$/, [{
                id: 't1', name: 'household', color: '#14b8a6', version: 2, usageCount: 3, transactionCount: 2,
            }])
            .on('GET', /\/categories$/, {
                categories: [{
                    id: 'e1', name: 'Food', parentId: null, isSystem: false, isActive: true, categoryKind: 'expense',
                    version: 3, transactionCount: 2, childCount: 0, total: 12.34,
                }],
                currencyCode: 'USD',
            })
            .on('GET', /\/overview$/, { currencyCode: 'USD', accountGroups: [] });
    }

    it('on a handset: a tab replaces the entry, so Back leaves Structure instead of walking the tabs', async () => {
        serveStructure();
        const { router, user } = renderApp('/', HANDSET);
        await screen.findByText('Ledger A');
        await openStructure(router);
        const tabs = await screen.findByRole('tablist', { name: 'Structure sections' });
        expect(within(tabs).getByRole('tab', { name: /^Accounts/, selected: true })).toBeInTheDocument();
        const entries = window.history.length;

        await user.click(within(tabs).getByRole('tab', { name: /^Categories/ }));
        await waitFor(() => expect(here(router)).toBe(CATEGORIES));
        expect(within(tabs).getByRole('tab', { name: /^Categories/, selected: true })).toBeInTheDocument();
        // Categories opens its groups folded: the group is the row this tab draws first.
        expect(await screen.findByText('Expense')).toBeInTheDocument();

        await user.click(within(tabs).getByRole('tab', { name: /^Tags/ }));
        await waitFor(() => expect(here(router)).toBe(TAGS));
        expect(await screen.findByText('household')).toBeInTheDocument();
        // Two switches wrote no entry.
        expect(window.history.length).toBe(entries);

        await act(async () => { router.history.back(); });

        await waitFor(() => expect(here(router)).toBe('/'));
        expect(await screen.findByRole('region', { name: 'Manage ledgers' })).toBeInTheDocument();
    });

    it('on a desktop window: a tab is a link that adds an entry, so Back steps to the tab before', async () => {
        serveStructure();
        const { router, user } = renderApp('/', DESKTOP);
        await screen.findByText('Ledger A');
        await openStructure(router);
        const nav = await screen.findByRole('navigation', { name: 'Structure sections' });
        expect(screen.queryByRole('tablist', { name: 'Structure sections' })).toBeNull();
        const entries = window.history.length;

        await user.click(within(nav).getByRole('link', { name: /^Categories/ }));
        await waitFor(() => expect(here(router)).toBe(CATEGORIES));
        expect(await screen.findByText('Food')).toBeInTheDocument();
        expect(window.history.length).toBe(entries + 1);

        await act(async () => { router.history.back(); });

        await waitFor(() => expect(here(router)).toBe(ACCOUNTS));
    });
});
