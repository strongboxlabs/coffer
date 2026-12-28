import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { account, CHECKING, homeStub, installHomePhoneHarness, layoutWith, renderHomePhone } from './homePhoneTestKit';
import { renderHome } from '../homeTestFixtures';
import { panelOf } from './homePhoneFixtures';

installHomePhoneHarness();

// Opening a widget's settings moves focus into the panel, as the desktop Overview does: the
// reader who opened it from the actions sheet (which is closing) holds focus nowhere else, and
// the next key must reach the panel. Every name is invented.

const accounts = [account({ id: CHECKING, name: 'Account A', accountType: 'bank' })];

/** What a widget's panel puts focus on first (its first control a Tab would reach), by role and name. */
const WIDGETS = [
    { name: 'Problems', panel: /^Problems/, layout: {}, first: { role: 'checkbox', name: 'Collapse to one line when clear' } },
    { name: 'Bills & income', panel: /^Bills & income/, layout: {}, first: { role: 'button', name: '7 days' } },
] as const;

describe.each(WIDGETS)('$name: opening Settings…', (widget) => {
    it('desktop reference: focus goes to the first control of the panel', async () => {
        const user = userEvent.setup({ delay: null });
        homeStub({ accounts, prefs: layoutWith(widget.layout) });
        renderHome();
        await user.click(await screen.findByRole('button', { name: `${widget.name} actions` }));
        await user.click(await screen.findByRole('menuitem', { name: 'Settings…' }));

        const settings = await screen.findByRole('group', { name: `${widget.name} settings` });
        await waitFor(() => expect(settings.contains(document.activeElement)).toBe(true));
        expect(within(settings).getByRole(widget.first.role, { name: widget.first.name })).toHaveFocus();
    });

    it('moves focus into the settings panel on the phone, on the same control', async () => {
        const user = userEvent.setup({ delay: null });
        homeStub({ accounts, prefs: layoutWith(widget.layout) });
        renderHomePhone();
        await panelOf(widget.panel);
        const opener = screen.getByRole('button', { name: `${widget.name} actions` });
        await user.click(opener);
        await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Settings…' }));

        const settings = await screen.findByRole('group', { name: `${widget.name} settings` });
        // Anchor: the sheet has closed, so whatever focus it handed back has been handed.
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await waitFor(() => expect(settings.contains(document.activeElement)).toBe(true));
        expect(opener).not.toHaveFocus();
        expect(within(settings).getByRole(widget.first.role, { name: widget.first.name })).toHaveFocus();
    });

    it('moves no focus into a panel until one is opened', async () => {
        homeStub({ accounts, prefs: layoutWith(widget.layout) });
        renderHomePhone();
        await panelOf(widget.panel);

        expect(screen.getByRole('button', { name: `${widget.name} actions` })).toBeInTheDocument();
        expect(screen.queryByRole('group', { name: `${widget.name} settings` })).toBeNull();
        expect(document.querySelector('[data-widget-settings]')).toBeNull();
    });
});

// Closing it (Cancel, Save, Escape) gives focus back to the widget's actions button, as the desktop
// Overview does: the panel held focus and is going, and focus left on the page would be nowhere.

const CLOSERS = [
    { how: 'Cancel', close: async (user: ReturnType<typeof userEvent.setup>, settings: HTMLElement) => { await user.click(within(settings).getByRole('button', { name: 'Cancel' })); } },
    { how: 'Save', close: async (user: ReturnType<typeof userEvent.setup>, settings: HTMLElement) => { await user.click(within(settings).getByRole('button', { name: 'Save' })); } },
    { how: 'Escape', close: async (user: ReturnType<typeof userEvent.setup>) => { await user.keyboard('{Escape}'); } },
] as const;

describe.each(WIDGETS)('$name: closing Settings…', (widget) => {
    describe.each(CLOSERS)('with $how', (closer) => {
        it('desktop reference: focus goes back to the actions button', async () => {
            const user = userEvent.setup({ delay: null });
            homeStub({ accounts, prefs: layoutWith(widget.layout) });
            renderHome();
            await user.click(await screen.findByRole('button', { name: `${widget.name} actions` }));
            await user.click(await screen.findByRole('menuitem', { name: 'Settings…' }));
            const settings = await screen.findByRole('group', { name: `${widget.name} settings` });
            await waitFor(() => expect(settings.contains(document.activeElement)).toBe(true));

            await closer.close(user, settings);

            await waitFor(() => expect(screen.queryByRole('group', { name: `${widget.name} settings` })).toBeNull());
            await waitFor(() => expect(screen.getByRole('button', { name: `${widget.name} actions` })).toHaveFocus());
        });

        it('gives focus back to the actions button on the phone', async () => {
            const user = userEvent.setup({ delay: null });
            homeStub({ accounts, prefs: layoutWith(widget.layout) });
            renderHomePhone();
            await panelOf(widget.panel);
            await user.click(screen.getByRole('button', { name: `${widget.name} actions` }));
            await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Settings…' }));
            const settings = await screen.findByRole('group', { name: `${widget.name} settings` });
            // Anchor: the sheet has closed and focus is inside the panel, so the close is the next thing that moves it.
            await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
            await waitFor(() => expect(settings.contains(document.activeElement)).toBe(true));

            await closer.close(user, settings);

            await waitFor(() => expect(screen.queryByRole('group', { name: `${widget.name} settings` })).toBeNull());
            await waitFor(() => expect(screen.getByRole('button', { name: `${widget.name} actions` })).toHaveFocus());
        });
    });
});
