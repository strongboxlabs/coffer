import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';

import { DESKTOP, HANDSET } from '@/lib/layoutModeTestKit';

import { homeStub, LEDGER } from './routes/ledgers/home/homeTestFixtures';
import { panelOf } from './routes/ledgers/home/phone/homePhoneFixtures';
import { here, installFlowsHarness, renderApp, SYSTEM_VERSION } from './router.phoneFlowsTestKit';

// The Overview's links into Settings through the app's own router (ADR-0135 D1): on a handset each
// lands on its section (a section is reached by its `tab`, and an address with no tab is the index),
// and Back from a section a link opened replaces it with the index rather than stacking a second
// one; on a desktop window the same links land on the page's tabs, General the default. Mocked at
// `fetch`; every name is synthetic. No money is written.

installFlowsHarness();

const OVERVIEW = `/ledgers/${LEDGER}`;
const SETTINGS = `${OVERVIEW}/settings`;

/** The Overview's reads, and the few the signed-in shell makes beyond them. */
function serveOverview(over: Parameters<typeof homeStub>[0] = {}) {
    return homeStub(over)
        .on('GET', /\/accounts\/balances$/, [])
        .on('GET', /\/account-folders$/, [])
        .on('GET', /\/reports\/pins$/, [])
        .on('GET', /\/notifications\/events$/, [])
        .on('GET', /^\/api\/admin\/notifications\/attention$/, { worst: null, subjects: [], upgradeVersion: null })
        .on('GET', /^\/api\/meta\/version$/, SYSTEM_VERSION);
}

const feedsAndChecks = () => panelOf(/^Feeds & checks/);

describe('the Overview\'s Settings links', () => {
    it.each([
        ['Backup', 'snapshots', 'Snapshots'],
        ['Checks', 'general', 'General'],
        ['Prices', 'quotes', 'Quotes'],
    ])('on a handset: %s opens the %s section, and Back leaves Settings by way of the index', async (link, tab, heading) => {
        serveOverview();
        const { router, user } = renderApp(OVERVIEW, HANDSET);

        await user.click(within(await feedsAndChecks()).getByRole('link', { name: link }));

        await waitFor(() => expect(here(router)).toBe(`${SETTINGS}?tab=${tab}`));
        expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
        expect(screen.queryByRole('navigation', { name: 'Settings sections' })).toBeNull();
        // A link opened it, not the index: no marker, so Back replaces it with the index.
        expect(router.state.location.state.fromIndex).toBeUndefined();
        const entries = window.history.length;

        await user.click(screen.getByRole('button', { name: 'Back' }));

        await waitFor(() => expect(here(router)).toBe(SETTINGS));
        expect(await screen.findByRole('navigation', { name: 'Settings sections' })).toBeInTheDocument();
        expect(window.history.length).toBe(entries);
        // The entry behind the index is the Overview the link was on.
        router.history.back();
        await waitFor(() => expect(here(router)).toBe(OVERVIEW));
    });

    it.each([
        ['Backup', 'snapshots', 'Snapshots'],
        ['Prices', 'quotes', 'Quotes'],
    ])('on a desktop window: %s opens the %s tab of the Settings page', async (link, tab, tabName) => {
        serveOverview();
        const { router, user } = renderApp(OVERVIEW, DESKTOP);

        await user.click(within(await feedsAndChecks()).getByRole('link', { name: link }));

        const tabs = await screen.findByRole('tablist', { name: 'Settings sections' });
        expect(within(tabs).getByRole('tab', { name: tabName, selected: true })).toBeInTheDocument();
        expect(here(router)).toBe(`${SETTINGS}?tab=${tab}`);
        expect(screen.queryByRole('navigation', { name: 'Settings sections' })).toBeNull();
    });

    it('on a desktop window: Checks opens General with no tab in the address, as it always has', async () => {
        serveOverview();
        const { router, user } = renderApp(OVERVIEW, DESKTOP);

        await user.click(within(await feedsAndChecks()).getByRole('link', { name: 'Checks' }));

        const tabs = await screen.findByRole('tablist', { name: 'Settings sections' });
        expect(within(tabs).getByRole('tab', { name: 'General', selected: true })).toBeInTheDocument();
        expect(here(router)).toBe(SETTINGS);
    });
});
