import { afterEach, describe, expect, it } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { writeLayoutPreference } from '@/lib/layoutMode';

import { SystemPhone } from './SystemPhone';
import { SINCE, here, renderSystem } from './systemPhoneTestKit';

// System on a phone (ADR-0135 D1): an index of sections at /system, a section's page at
// /system?tab=<section>, and a back chevron that never stacks two index entries. Mocked at `fetch`;
// every name is synthetic.

afterEach(() => {
    writeLayoutPreference('auto');
    localStorage.clear();
});

const ADMIN_ROWS = ['Appearance', 'About', 'Encryption', 'Backups', 'Upgrade', 'MCP', 'Notifications', 'Users'];

/** The index's row names, in order. */
async function rowNames(): Promise<string[]> {
    const nav = await screen.findByRole('navigation', { name: 'System sections' });
    return within(nav).getAllByRole('button').map((b) => b.textContent ?? '');
}

describe('the System index', () => {
    it('lists an admin\'s eight sections, Appearance first and About second, then the desktop\'s order', async () => {
        renderSystem({ component: SystemPhone });

        await waitFor(async () => expect(await rowNames()).toEqual(ADMIN_ROWS));
        expect(screen.getByRole('heading', { level: 1, name: 'System' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Menu' })).toBeInTheDocument();
        expect(screen.getByText('Deployment-wide settings.')).toBeInTheDocument();
    });

    it('lists a non-admin\'s two sections, and asks nothing about attention for them', async () => {
        const { stub } = renderSystem({
            who: 'member',
            attention: {
                worst: 'warning',
                subjects: [{ subject: 'upgrade', severity: 'warning', since: SINCE }],
                upgradeVersion: '0.131.0',
            },
        component: SystemPhone,
        });

        // Anchor on the sign-in read having answered, then on the two rows.
        await waitFor(() => expect(stub.callsTo('GET', /\/api\/auth\/me$/)).toHaveLength(1));
        await waitFor(async () => expect(await rowNames()).toEqual(['Appearance', 'About']));
        await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
        expect(await rowNames()).toEqual(['Appearance', 'About']);
        expect(stub.callsTo('GET', /\/attention$/)).toHaveLength(0);
        expect(screen.queryByText(/update available/i)).toBeNull();
    });

    it('draws the two open rows first while who is signed in is read, then the admin rows with the two kept in place', async () => {
        const { releaseMe } = renderSystem({ who: 'pending', component: SystemPhone });

        expect(await rowNames()).toEqual(['Appearance', 'About']);

        await act(async () => { releaseMe(); });

        await waitFor(async () => expect(await rowNames()).toEqual(ADMIN_ROWS));
    });

    it('draws the two open rows when the read of who is signed in failed', async () => {
        const { stub } = renderSystem({ who: 'failed', component: SystemPhone });

        await waitFor(() => expect(stub.callsTo('GET', /\/api\/auth\/me$/)).toHaveLength(1));
        await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
        expect(await rowNames()).toEqual(['Appearance', 'About']);
    });

    it('puts the desktop\'s dots on Upgrade and Notifications, each for its own subject, in the row\'s name', async () => {
        renderSystem({
            attention: {
                worst: 'critical',
                subjects: [
                    { subject: 'backup', severity: 'critical', since: SINCE },
                    { subject: 'upgrade', severity: 'warning', since: SINCE },
                ],
                upgradeVersion: '0.131.0',
            },
            component: SystemPhone,
        });

        const upgrade = await screen.findByRole('button', { name: 'Upgrade Update available: 0.131.0' });
        const notifications = screen.getByRole('button', { name: 'Notifications 1 problem outstanding on this install' });
        // The weight difference the desktop settled on: an outline for a warning, a fill for critical.
        expect(upgrade.querySelector('.border-mark-warning')).not.toBeNull();
        expect(notifications.querySelector('.bg-mark-danger')).not.toBeNull();
        // The rows with nothing outstanding carry no dot.
        expect(screen.getByRole('button', { name: 'Appearance' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Users' })).toBeInTheDocument();
    });

    it('opens a section on a tap, with the index as the entry behind it', async () => {
        const user = userEvent.setup();
        const { router } = renderSystem({ component: SystemPhone });
        await screen.findByRole('button', { name: 'About' });

        await user.click(screen.getByRole('button', { name: 'About' }));

        await waitFor(() => expect(here(router)).toBe('/system?tab=about'));
        expect(await screen.findByRole('heading', { level: 1, name: 'About' })).toBeInTheDocument();
        expect(screen.queryByRole('navigation', { name: 'System sections' })).toBeNull();
        expect(await screen.findByText(/schema 139/i)).toBeInTheDocument();
    });
});

describe('a section\'s page', () => {
    it('opens the section a deep link names, with the System crumb', async () => {
        renderSystem({ entries: ['/system?tab=appearance'], component: SystemPhone });

        expect(await screen.findByRole('heading', { level: 1, name: 'Appearance' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'System' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Back' })).toBeInTheDocument();
        // A section's bar has the Back chevron, not the index's Menu.
        expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
    });

    it('opens About for an explicit about, which is a section and not the index', async () => {
        renderSystem({ entries: ['/system?tab=about'], component: SystemPhone });

        expect(await screen.findByRole('heading', { level: 1, name: 'About' })).toBeInTheDocument();
        expect(screen.queryByRole('navigation', { name: 'System sections' })).toBeNull();
    });

    it('opens the About section for a tab it does not know', async () => {
        renderSystem({ entries: ['/system?tab=nonsense'], component: SystemPhone });

        expect(await screen.findByRole('heading', { level: 1, name: 'About' })).toBeInTheDocument();
    });

    it('opens an admin section for an admin', async () => {
        renderSystem({ entries: ['/system?tab=encryption'], component: SystemPhone });

        expect(await screen.findByRole('heading', { level: 1, name: 'Encryption' })).toBeInTheDocument();
    });

    it('opens About for a non-admin who reaches an admin section, as the desktop does', async () => {
        renderSystem({ who: 'member', entries: ['/system?tab=encryption'], component: SystemPhone });

        expect(await screen.findByRole('heading', { level: 1, name: 'About' })).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Encryption' })).toBeNull();
    });

    it('draws an admin section\'s frame with Loading while who is signed in is read, and never About first', async () => {
        const { releaseMe } = renderSystem({ who: 'pending', entries: ['/system?tab=encryption'], component: SystemPhone });

        expect(await screen.findByRole('heading', { level: 1, name: 'Encryption' })).toBeInTheDocument();
        expect(screen.getByText('Loading…')).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'About' })).toBeNull();

        await act(async () => { releaseMe(); });
        expect(await screen.findByText('Master key')).toBeInTheDocument();
    });
});

describe('the back chevron', () => {
    it('steps back to the index entry when the section was opened from the index', async () => {
        const user = userEvent.setup();
        const { router } = renderSystem({ entries: ['/', '/system'], component: SystemPhone });
        await user.click(await screen.findByRole('button', { name: 'Appearance' }));
        await screen.findByRole('heading', { level: 1, name: 'Appearance' });
        expect(router.history.length).toBe(3);

        await user.click(screen.getByRole('button', { name: 'Back' }));

        await waitFor(() => expect(here(router)).toBe('/system'));
        expect(await screen.findByRole('navigation', { name: 'System sections' })).toBeInTheDocument();
        // It stepped back: the entry the index pushed is gone from behind, so there is no second index entry.
        expect(router.history.length).toBe(3);
        router.history.back();
        await waitFor(() => expect(here(router)).toBe('/'));
    });

    it('replaces a deep-linked section with the index, leaving the entry before it where it was', async () => {
        const user = userEvent.setup();
        const { router } = renderSystem({ entries: ['/', '/system?tab=appearance'], component: SystemPhone });
        await screen.findByRole('heading', { level: 1, name: 'Appearance' });

        await user.click(screen.getByRole('button', { name: 'Back' }));

        await waitFor(() => expect(here(router)).toBe('/system'));
        expect(await screen.findByRole('navigation', { name: 'System sections' })).toBeInTheDocument();
        // One entry for the index, not two: the section's entry was replaced.
        expect(router.history.length).toBe(2);
        router.history.back();
        await waitFor(() => expect(here(router)).toBe('/'));
    });

    it('never stacks two index entries across several sections opened from the index', async () => {
        const user = userEvent.setup();
        const { router } = renderSystem({ entries: ['/', '/system'], component: SystemPhone });

        for (const name of ['About', 'Appearance', 'About']) {
            await user.click(await screen.findByRole('button', { name }));
            await screen.findByRole('heading', { level: 1, name });
            await user.click(screen.getByRole('button', { name: 'Back' }));
            await screen.findByRole('navigation', { name: 'System sections' });
            await waitFor(() => expect(here(router)).toBe('/system'));
        }

        // Everything pushed was popped again: the index is on top of the entry it started on.
        const entries: string[] = [];
        while (router.history.canGoBack()) {
            entries.push(here(router));
            router.history.back();
            await waitFor(() => expect(here(router)).not.toBe(entries[entries.length - 1]));
        }
        expect(entries).toEqual(['/system']);
        expect(here(router)).toBe('/');
    });
});
