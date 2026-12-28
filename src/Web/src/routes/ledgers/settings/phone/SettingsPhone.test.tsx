import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { readLastLedgerId } from '@/lib/lastLedger';

import {
    LEDGER_ID, ROUTES, SETTINGS_PATH, here, installRestHarness, renderSettings, serveRest,
} from './settingsRestFixtures';

// Settings on a phone (ADR-0135 D1): the index of nine sections at /settings, a section's page at
// /settings?tab=<section>, every shipped address landing where it meant to, and a back chevron that never
// stacks two index entries. Mocked at `fetch`; every name is synthetic. No money is written.

installRestHarness();

afterEach(() => {
    cleanup();
    window.sessionStorage.clear();
});

const SECTIONS = [
    ['general', 'General'],
    ['members', 'Members'],
    ['snapshots', 'Snapshots'],
    ['feeds', 'Bank feeds'],
    ['quotes', 'Quotes'],
    ['rates', 'Exchange rates'],
    ['notifications', 'Notifications'],
    ['activity', 'Activity'],
    ['layouts', 'Import layouts'],
] as const;

/** The index's row names, in order. */
async function rowNames(): Promise<string[]> {
    const nav = await screen.findByRole('navigation', { name: 'Settings sections' });
    return within(nav).getAllByRole('button').map((b) => b.textContent ?? '');
}

const heading = (name: string) => screen.findByRole('heading', { level: 1, name });

describe('the Settings index', () => {
    it('lists the nine sections in the desktop\'s order, with the Menu button', async () => {
        serveRest({ role: 'owner' });
        renderSettings('phone', { at: '' });

        expect(await rowNames()).toEqual(SECTIONS.map(([, label]) => label));
        expect(screen.getByRole('button', { name: 'Menu' })).toBeInTheDocument();
        expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
        expect(screen.getByText('Per-ledger administration.')).toBeInTheDocument();
    });

    it('lists all nine for a viewer too: each section draws what its reader may do', async () => {
        serveRest({ role: 'viewer' });
        renderSettings('phone', { at: '' });

        expect(await rowNames()).toEqual(SECTIONS.map(([, label]) => label));
    });

    it('opens a section by its row, with the section\'s own page and the Settings crumb', async () => {
        const user = userEvent.setup();
        serveRest({ role: 'owner' });
        const { router } = renderSettings('phone', { at: '' });

        await user.click(await screen.findByRole('button', { name: 'Bank feeds' }));

        await waitFor(() => expect(here(router)).toBe(`${SETTINGS_PATH}?tab=feeds`));
        expect(await heading('Bank feeds')).toBeInTheDocument();
        expect(screen.queryByRole('navigation', { name: 'Settings sections' })).toBeNull();
        expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('href', SETTINGS_PATH);
        expect(screen.getByRole('button', { name: 'Back' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
    });
});

describe('every address lands where it meant to', () => {
    it.each(SECTIONS)('?tab=%s opens %s', async (tab, label) => {
        serveRest({ role: 'owner' });
        renderSettings('phone', { at: `?tab=${tab}` });

        expect(await heading(label)).toBeInTheDocument();
        expect(screen.queryByRole('navigation', { name: 'Settings sections' })).toBeNull();
    });

    it('opens General for a tab it does not know, and for the retired dashboard tab', async () => {
        serveRest({ role: 'owner' });
        renderSettings('phone', { at: '?tab=nonsense' });
        expect(await heading('General')).toBeInTheDocument();
        cleanup();

        serveRest({ role: 'owner' });
        renderSettings('phone', { at: '?tab=dashboard' });
        expect(await heading('General')).toBeInTheDocument();
    });

    it('opens General and runs the check once for check=true with no tab, and the address keeps General', async () => {
        const stub = serveRest({ role: 'owner' });
        const { router } = renderSettings('phone', { at: '?check=true' });

        expect(await heading('General')).toBeInTheDocument();
        await waitFor(() => expect(stub.callsTo('POST', ROUTES.consistency)).toHaveLength(1));
        // The address keeps General: stripped to nothing it would be the index, and the report would unmount.
        await waitFor(() => expect(here(router)).toBe(`${SETTINGS_PATH}?tab=general`));
        expect(await screen.findByRole('heading', { level: 1, name: 'General' })).toBeInTheDocument();
        expect(screen.queryByRole('navigation', { name: 'Settings sections' })).toBeNull();
        await new Promise<void>((resolve) => setTimeout(resolve, 30));
        expect(stub.callsTo('POST', ROUTES.consistency)).toHaveLength(1);
    });

    it('lets a tab win over check: the named section opens and no check runs', async () => {
        const stub = serveRest({ role: 'owner' });
        renderSettings('phone', { at: '?tab=feeds&check=true' });

        expect(await heading('Bank feeds')).toBeInTheDocument();
        await screen.findByText('Connected (1)');
        await new Promise<void>((resolve) => setTimeout(resolve, 30));
        expect(stub.callsTo('POST', ROUTES.consistency)).toHaveLength(0);
    });

    it('runs no check on the index or on a section opened with no check in the address', async () => {
        const stub = serveRest({ role: 'owner' });
        renderSettings('phone', { at: '?tab=general' });

        expect(await heading('General')).toBeInTheDocument();
        await new Promise<void>((resolve) => setTimeout(resolve, 30));
        expect(stub.callsTo('POST', ROUTES.consistency)).toHaveLength(0);
    });

    it('records the ledger as the last one opened, as the desktop\'s rail does', async () => {
        serveRest({ role: 'owner' });
        renderSettings('phone', { at: '' });
        await rowNames();

        await waitFor(() => expect(readLastLedgerId()).toBe(LEDGER_ID));
    });
});

describe('the back chevron', () => {
    it('steps back to the index entry when the section was opened from the index', async () => {
        const user = userEvent.setup();
        serveRest({ role: 'owner' });
        const { router } = renderSettings('phone', { entries: ['/', SETTINGS_PATH] });
        await user.click(await screen.findByRole('button', { name: 'Bank feeds' }));
        await heading('Bank feeds');
        expect(router.history.length).toBe(3);

        await user.click(screen.getByRole('button', { name: 'Back' }));

        await waitFor(() => expect(here(router)).toBe(SETTINGS_PATH));
        expect(await screen.findByRole('navigation', { name: 'Settings sections' })).toBeInTheDocument();
        // It stepped back: the entry the index pushed is behind it, so there is no second index entry.
        router.history.back();
        await waitFor(() => expect(here(router)).toBe('/'));
    });

    it('replaces a deep-linked section with the index, leaving the entry before it where it was', async () => {
        const user = userEvent.setup();
        serveRest({ role: 'owner' });
        const { router } = renderSettings('phone', { entries: ['/', `${SETTINGS_PATH}?tab=feeds`] });
        await heading('Bank feeds');

        await user.click(screen.getByRole('button', { name: 'Back' }));

        await waitFor(() => expect(here(router)).toBe(SETTINGS_PATH));
        expect(await screen.findByRole('navigation', { name: 'Settings sections' })).toBeInTheDocument();
        // One entry for the index, not two: the section's entry was replaced.
        expect(router.history.length).toBe(2);
        router.history.back();
        await waitFor(() => expect(here(router)).toBe('/'));
    });

    it('replaces a section reached by a link from another section with the index, not steps back into it', async () => {
        const user = userEvent.setup();
        serveRest({ role: 'owner' });
        const { router } = renderSettings('phone', { entries: ['/', SETTINGS_PATH] });
        await user.click(await screen.findByRole('button', { name: 'Exchange rates' }));
        await heading('Exchange rates');
        await user.click(screen.getByRole('link', { name: 'Quotes' }));
        await heading('Quotes');
        await waitFor(() => expect(here(router)).toBe(`${SETTINGS_PATH}?tab=quotes`));

        await user.click(screen.getByRole('button', { name: 'Back' }));

        await waitFor(() => expect(here(router)).toBe(SETTINGS_PATH));
        expect(await screen.findByRole('navigation', { name: 'Settings sections' })).toBeInTheDocument();
        // The entry behind is the section the link left, not a second index entry.
        router.history.back();
        await waitFor(() => expect(here(router)).toBe(`${SETTINGS_PATH}?tab=rates`));
    });

    it('never stacks two index entries across several sections opened from the index', async () => {
        const user = userEvent.setup();
        serveRest({ role: 'owner' });
        const { router } = renderSettings('phone', { entries: ['/', SETTINGS_PATH] });

        for (const name of ['Members', 'Activity', 'Members']) {
            await user.click(await screen.findByRole('button', { name }));
            await heading(name);
            await user.click(screen.getByRole('button', { name: 'Back' }));
            await screen.findByRole('navigation', { name: 'Settings sections' });
            await waitFor(() => expect(here(router)).toBe(SETTINGS_PATH));
        }

        // Everything pushed was popped again: the index is on top of the entry it started on.
        const entries: string[] = [];
        while (router.history.canGoBack()) {
            entries.push(here(router));
            router.history.back();
            await waitFor(() => expect(here(router)).not.toBe(entries[entries.length - 1]));
        }
        expect(entries).toEqual([SETTINGS_PATH]);
        expect(here(router)).toBe('/');
    });
});
