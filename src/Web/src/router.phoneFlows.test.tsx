import { describe, expect, it } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';

import { DESKTOP, HANDSET } from '@/lib/layoutModeTestKit';

import {
    LEDGER_ID as SETTINGS_LEDGER, ROUTES, currentStub, installRestHarness, serveRest,
} from './routes/ledgers/settings/phone/settingsRestFixtures';
import {
    ADMIN, freshShell, here, installFlowsHarness, renderApp, serveShell,
} from './router.phoneFlowsTestKit';

// System through the app's own router (ADR-0135 D1): the index of sections on a handset, each section
// its own page, the Back chevron that never stacks two index entries, and the Drive provider's
// return. Each flow also runs on a desktop window to prove the desktop drawing is unchanged: the tab
// strip, one address per tab, no index. Mocked at `fetch`; every name is synthetic. No money is written.

installFlowsHarness();
// The Settings flows answer through the Settings sections' own server (a fetch stub per test).
installRestHarness();

const LEDGER_A = '00000000-0000-0000-0000-0000000000a1';
const LEDGER_LIST = [{ id: LEDGER_A, name: 'Ledger A', role: 'owner', currencyCode: 'USD' }];

function serveSystem() {
    return freshShell({ who: ADMIN })
        .on('GET', /^\/api\/ledgers$/, LEDGER_LIST)
        .on('GET', /^\/api\/ledgers\/demo\/job$/, undefined)
        .on('GET', /^\/api\/admin\/backups$/, [])
        .on('GET', /^\/api\/admin\/backups\/schedule$/, {
            enabled: false, hourLocal: 2, minuteLocal: 0, timezone: 'UTC', lastRunAt: null, nextRunAt: null,
            lastSuccessAt: null, passphraseConfigured: true, consecutiveFailures: 0, lastError: null,
            lastFailureAt: null, disabledReason: null,
        })
        .on('GET', /^\/api\/admin\/backups\/retention$/, { retentionDaily: 14, retentionWeekly: 8, retentionMonthly: 12 })
        .on('GET', /^\/api\/admin\/backups\/restore\/limits$/, { partSizeBytes: 49 * 1024 * 1024 })
        .on('GET', /^\/api\/admin\/drive-sync$/, {
            enabled: false, connected: true, connectedEmail: 'user-a@example.com', folderName: 'Coffer Backups',
            installId: 'a1b2c3d4', lastSyncAt: null, lastSyncStatus: null, lastSyncError: null,
        });
}

const indexNav = () => screen.findByRole('navigation', { name: 'System sections' });

describe('System: the index, a section, and Back', () => {
    it('on a handset: Menu leads to the index, a row opens its section, Back returns to the index, Back again leaves System', async () => {
        const stub = serveSystem();
        const { router, user } = renderApp('/', HANDSET);
        await user.click(await screen.findByRole('button', { name: 'Menu' }));
        await user.click(await screen.findByRole('link', { name: 'System settings' }));

        const nav = await indexNav();
        expect(here(router)).toBe('/system');
        // Anchor: the index lists the sections, and the desktop's tab strip is not drawn.
        expect(within(nav).getByRole('button', { name: 'About' })).toBeInTheDocument();
        expect(screen.queryByRole('tab', { name: 'About' })).toBeNull();

        await user.click(within(nav).getByRole('button', { name: 'About' }));

        await waitFor(() => expect(here(router)).toBe('/system?tab=about'));
        expect(await screen.findByRole('heading', { level: 1, name: 'About' })).toBeInTheDocument();
        expect(screen.queryByRole('navigation', { name: 'System sections' })).toBeNull();
        expect(router.state.location.state.fromIndex).toBe(true);

        await user.click(screen.getByRole('button', { name: 'Back' }));

        await waitFor(() => expect(here(router)).toBe('/system'));
        await indexNav();
        // It stepped back: the entry before the index is the hub, not a second index.
        await act(async () => { router.history.back(); });
        await waitFor(() => expect(here(router)).toBe('/'));
        expect(stub.unrouted).toEqual([]);
    });

    it('on a desktop window: /system is the tab strip, a tab is one address, and no index is drawn', async () => {
        serveSystem();
        const { router, user } = renderApp('/system', DESKTOP);

        const tabs = await screen.findByRole('tablist', { name: 'System sections' });
        expect(within(tabs).getByRole('tab', { name: 'About', selected: true })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();

        await user.click(within(tabs).getByRole('tab', { name: 'Backups' }));

        await waitFor(() => expect(here(router)).toBe('/system?tab=backups'));
        expect(within(tabs).getByRole('tab', { name: 'Backups', selected: true })).toBeInTheDocument();
        expect(await screen.findByText('Encrypted whole-database backups.', { exact: false })).toBeInTheDocument();
    });
});

describe('System: the Drive provider\'s return', () => {
    // The OAuth callback lands the browser on the page with `?drive=<result>`, cold: nothing the
    // router wrote is in the address but what the provider sent. Whatever the entry's history state
    // carries (the router's keys, the marker a section opened from the index leaves) must survive
    // the hook taking the parameter off the address.
    const STATE = { __TSR_index: 2, key: 'entry-a', fromIndex: true };

    it('on a handset: lands on Backups, says the connection landed, and keeps the history state', async () => {
        const stub = serveSystem();
        const { router } = renderApp('/system?tab=backups&drive=connected', HANDSET, STATE);

        expect(await screen.findByText('Google Drive connected.')).toBeInTheDocument();
        expect(screen.getByRole('heading', { level: 1, name: 'Backups' })).toBeInTheDocument();
        expect(screen.queryByRole('navigation', { name: 'System sections' })).toBeNull();
        await waitFor(() => expect(window.location.search).toBe('?tab=backups'));
        expect(window.history.state).toMatchObject(STATE);
        expect(here(router)).toBe('/system?tab=backups');
        expect(router.state.location.state.fromIndex).toBe(true);
        expect(stub.unrouted).toEqual([]);
    });

    it('on a desktop window: lands on the Backups tab with the same notice, the history state kept', async () => {
        serveSystem();
        const { router } = renderApp('/system?tab=backups&drive=connected', DESKTOP, STATE);

        expect(await screen.findByText('Google Drive connected.')).toBeInTheDocument();
        const tabs = await screen.findByRole('tablist', { name: 'System sections' });
        expect(within(tabs).getByRole('tab', { name: 'Backups', selected: true })).toBeInTheDocument();
        await waitFor(() => expect(window.location.search).toBe('?tab=backups'));
        expect(window.history.state).toMatchObject(STATE);
        expect(here(router)).toBe('/system?tab=backups');
    });
});

// ---- Settings ---------------------------------------------------------------------------------------------

describe('Settings: the index, a section, and the shipped addresses', () => {
    const SETTINGS = `/ledgers/${SETTINGS_LEDGER}/settings`;

    function serveSettings() {
        const stub = currentStub();
        serveShell(stub);
        serveRest({ role: 'owner' });
        return stub;
    }

    const sections = () => screen.findByRole('navigation', { name: 'Settings sections' });

    it('on a handset: /settings is the index, a row opens its section, Back returns to the index', async () => {
        serveSettings();
        const { router, user } = renderApp(SETTINGS, HANDSET);

        const nav = await sections();
        expect(here(router)).toBe(SETTINGS);
        expect(screen.queryByRole('tab', { name: 'General' })).toBeNull();

        await user.click(within(nav).getByRole('button', { name: 'Bank feeds' }));

        await waitFor(() => expect(here(router)).toBe(`${SETTINGS}?tab=feeds`));
        expect(await screen.findByRole('heading', { level: 1, name: 'Bank feeds' })).toBeInTheDocument();
        expect(await screen.findByText('Connected (1)')).toBeInTheDocument();
        expect(screen.queryByRole('navigation', { name: 'Settings sections' })).toBeNull();

        await user.click(screen.getByRole('button', { name: 'Back' }));

        await waitFor(() => expect(here(router)).toBe(SETTINGS));
        await sections();
    });

    it('on a desktop window: /settings is General on the tab strip, and a tab is one address', async () => {
        serveSettings();
        const { router, user } = renderApp(SETTINGS, DESKTOP);

        const tabs = await screen.findByRole('tablist', { name: 'Settings sections' });
        expect(within(tabs).getByRole('tab', { name: 'General', selected: true })).toBeInTheDocument();
        expect(screen.queryByRole('navigation', { name: 'Settings sections' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();

        await user.click(within(tabs).getByRole('tab', { name: 'Bank feeds' }));

        await waitFor(() => expect(here(router)).toBe(`${SETTINGS}?tab=feeds`));
        expect(within(tabs).getByRole('tab', { name: 'Bank feeds', selected: true })).toBeInTheDocument();
        expect(await screen.findByText('Connected (1)')).toBeInTheDocument();
    });

    it('on a handset: ?tab=feeds opens the section, and Back replaces it with the index instead of stacking one', async () => {
        serveSettings();
        const { router, user } = renderApp(`${SETTINGS}?tab=feeds`, HANDSET);
        expect(await screen.findByRole('heading', { level: 1, name: 'Bank feeds' })).toBeInTheDocument();
        const entries = window.history.length;

        await user.click(screen.getByRole('button', { name: 'Back' }));

        await waitFor(() => expect(here(router)).toBe(SETTINGS));
        await sections();
        expect(window.history.length).toBe(entries);
    });

    it('on a desktop window: ?tab=feeds opens the Bank feeds tab', async () => {
        serveSettings();
        renderApp(`${SETTINGS}?tab=feeds`, DESKTOP);

        const tabs = await screen.findByRole('tablist', { name: 'Settings sections' });
        expect(within(tabs).getByRole('tab', { name: 'Bank feeds', selected: true })).toBeInTheDocument();
        expect(await screen.findByText('Connected (1)')).toBeInTheDocument();
    });

    it('on a handset: ?check=true opens General and runs the consistency check once', async () => {
        const stub = serveSettings();
        const { router } = renderApp(`${SETTINGS}?check=true`, HANDSET);

        expect(await screen.findByRole('heading', { level: 1, name: 'General' })).toBeInTheDocument();
        await waitFor(() => expect(stub.callsTo('POST', ROUTES.consistency)).toHaveLength(1));
        await waitFor(() => expect(here(router)).toBe(`${SETTINGS}?tab=general`));
        await new Promise<void>((resolve) => setTimeout(resolve, 30));
        expect(stub.callsTo('POST', ROUTES.consistency)).toHaveLength(1);
        expect(screen.queryByRole('navigation', { name: 'Settings sections' })).toBeNull();
    });

    it('on a desktop window: ?check=true opens General and runs the consistency check once', async () => {
        const stub = serveSettings();
        const { router } = renderApp(`${SETTINGS}?check=true`, DESKTOP);

        const tabs = await screen.findByRole('tablist', { name: 'Settings sections' });
        expect(within(tabs).getByRole('tab', { name: 'General', selected: true })).toBeInTheDocument();
        await waitFor(() => expect(stub.callsTo('POST', ROUTES.consistency)).toHaveLength(1));
        await waitFor(() => expect(router.state.location.search).not.toHaveProperty('check'));
        await new Promise<void>((resolve) => setTimeout(resolve, 30));
        expect(stub.callsTo('POST', ROUTES.consistency)).toHaveLength(1);
    });

    it('?check=1 asks for no check on either layout: the address reads it as the number 1, as the route\'s rule pins', async () => {
        const stub = serveSettings();
        const phone = renderApp(`${SETTINGS}?check=1`, HANDSET);
        // Anchor: the page has settled (the index is drawn) before the absence is read.
        await sections();
        await new Promise<void>((resolve) => setTimeout(resolve, 30));
        expect(stub.callsTo('POST', ROUTES.consistency)).toHaveLength(0);
        phone.unmount();

        renderApp(`${SETTINGS}?check=1`, DESKTOP);
        await screen.findByRole('tablist', { name: 'Settings sections' });
        await new Promise<void>((resolve) => setTimeout(resolve, 30));
        expect(stub.callsTo('POST', ROUTES.consistency)).toHaveLength(0);
    });
});
