import { describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { StubbedCall } from '@/lib/annotations/fetchStub';

import {
    account, CHECKING, homeStub, installHomePhoneHarness, layoutWith, renderHomePhone,
} from './homePhoneTestKit';
import { renderHome } from '../homeTestFixtures';
import { forecastOf, panelOf } from './homePhoneFixtures';

installHomePhoneHarness();

// A widget's settings panel on the phone Overview (ADR-0134 divergence 3): every widget with
// settings opens its panel from the actions sheet's Settings…, whichever component draws the
// widget, and the panel is the desktop's at touch size: no control under 44px and no popover
// picker. Save sends the PUT the desktop's Save sends. Every name and figure is invented.

const PUT = /\/preferences\/dashboard$/;
const saved = (call: StubbedCall) => ({ ...(call.body as object), updatedAt: '2026-03-12T15:00:00Z' });

/** A class that makes a control at least 44px tall (the phone's tokens: 44px and 48px). */
const TOUCH = /(?:^|\s)(?:min-h-control-44px|h-control-44px|h-control-48px|size-control-44px)(?:\s|$)/;
const isTouch = (el: Element | null) => el !== null && TOUCH.test(el.getAttribute('class') ?? '');

/** The controls of an open settings panel that are under 44px, by name. */
function smallControls(group: HTMLElement): string[] {
    const small: string[] = [];
    for (const b of within(group).queryAllByRole('button')) {
        if (!isTouch(b)) small.push(`button "${b.textContent ?? b.getAttribute('aria-label') ?? ''}"`);
    }
    // A checkbox is its label's target, as in the Filter sheet.
    for (const c of within(group).queryAllByRole('checkbox')) {
        if (!isTouch(c.closest('label'))) small.push(`checkbox "${c.closest('label')?.textContent ?? ''}"`);
    }
    for (const l of within(group).queryAllByRole('link')) {
        if (!isTouch(l)) small.push(`link "${l.textContent ?? ''}"`);
    }
    return small;
}

const noPopovers = (group: HTMLElement) => {
    expect(within(group).queryAllByRole('combobox')).toHaveLength(0);
    expect(within(group).queryAllByRole('listbox')).toHaveLength(0);
    expect(group.querySelectorAll('select')).toHaveLength(0);
};

const editAccounts = [
    account({ id: CHECKING, name: 'Account A', accountType: 'bank' }),
    account({ id: 'acct-brokerage', name: 'Brokerage A', accountType: 'investment' }),
    account({ id: 'cat-a', name: 'Category A', accountType: 'category', categoryKind: 'expense' }),
    account({ id: 'cat-b', name: 'Category B', accountType: 'category', categoryKind: 'expense' }),
];

/** The widgets the phone draws itself, with one setting to change in each. */
const OWN_DRAWINGS = [
    {
        name: 'Bills & income', panel: /^Bills & income/, layout: {}, change: async (s: HTMLElement, user: ReturnType<typeof userEvent.setup>) => {
            await user.click(within(within(s).getByRole('group', { name: 'Rows' })).getByRole('button', { name: '12' }));
        },
    },
    {
        name: 'To review', panel: /^To review/, layout: {}, change: async (s: HTMLElement, user: ReturnType<typeof userEvent.setup>) => {
            await user.click(within(within(s).getByRole('group', { name: 'Rows' })).getByRole('button', { name: '8' }));
        },
    },
    {
        name: 'Problems', panel: /^Problems/, layout: {}, change: async (s: HTMLElement, user: ReturnType<typeof userEvent.setup>) => {
            await user.click(within(s).getByRole('checkbox', { name: 'Collapse to one line when clear' }));
        },
    },
    {
        name: 'Recent transactions', panel: /^Recent transactions/, layout: { 'recent-transactions': { visible: true } },
        change: async (s: HTMLElement, user: ReturnType<typeof userEvent.setup>) => {
            await user.click(within(within(s).getByRole('group', { name: 'Show' })).getByRole('button', { name: 'Outflows' }));
        },
    },
    {
        name: 'Accounts', panel: /^Accounts/, layout: { accounts: { visible: true } }, change: async (s: HTMLElement, user: ReturnType<typeof userEvent.setup>) => {
            await user.click(within(s).getByRole('checkbox', { name: 'Include closed accounts' }));
        },
    },
];

describe.each(OWN_DRAWINGS)('$name on a phone: Settings…', (widget) => {
    it('opens the widget\'s settings panel from its actions sheet', async () => {
        homeStub({ accounts: editAccounts, prefs: layoutWith(widget.layout) });
        renderHomePhone();
        await panelOf(widget.panel);
        const user = userEvent.setup({ delay: null });

        await user.click(screen.getByRole('button', { name: `${widget.name} actions` }));
        await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Settings…' }));

        const settings = await screen.findByRole('group', { name: `${widget.name} settings` });
        expect(within(settings).getByRole('button', { name: 'Save' })).toBeInTheDocument();
        expect(within(settings).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
        // The sheet has closed and the panel is under the widget's own head.
        expect(screen.queryByRole('dialog')).toBeNull();
        expect((await panelOf(widget.panel)).contains(settings)).toBe(true);
    });

    it('Cancel closes it and sends nothing; Save sends the PUT the desktop\'s Save sends', async () => {
        const user = userEvent.setup({ delay: null });

        const desktopStub = homeStub({ accounts: editAccounts, prefs: layoutWith(widget.layout) });
        desktopStub.on('PUT', PUT, saved);
        const desktop = renderHome();
        await user.click(await screen.findByRole('button', { name: `${widget.name} actions` }));
        await user.click(await screen.findByRole('menuitem', { name: 'Settings…' }));
        const dSettings = await screen.findByRole('group', { name: `${widget.name} settings` });
        await widget.change(dSettings, user);
        await user.click(within(dSettings).getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(desktopStub.callsTo('PUT', PUT)).toHaveLength(1));
        const desktopBody = desktopStub.callsTo('PUT', PUT)[0]!.body;
        desktop.unmount();

        const phoneStub = homeStub({ accounts: editAccounts, prefs: layoutWith(widget.layout) });
        phoneStub.on('PUT', PUT, saved);
        renderHomePhone();
        await panelOf(widget.panel);
        await user.click(screen.getByRole('button', { name: `${widget.name} actions` }));
        await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Settings…' }));
        const cancelled = await screen.findByRole('group', { name: `${widget.name} settings` });
        await widget.change(cancelled, user);
        await user.click(within(cancelled).getByRole('button', { name: 'Cancel' }));
        expect(screen.queryByRole('group', { name: `${widget.name} settings` })).toBeNull();
        expect(phoneStub.callsTo('PUT', PUT)).toHaveLength(0);

        await user.click(screen.getByRole('button', { name: `${widget.name} actions` }));
        await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Settings…' }));
        const settings = await screen.findByRole('group', { name: `${widget.name} settings` });
        await widget.change(settings, user);
        await user.click(within(settings).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(phoneStub.callsTo('PUT', PUT)).toHaveLength(1));
        expect(phoneStub.callsTo('PUT', PUT)[0]!.body).toEqual(desktopBody);
        await waitFor(() => expect(screen.queryByRole('group', { name: `${widget.name} settings` })).toBeNull());
    });

    it('draws every control at 44px or more and no popover picker', async () => {
        homeStub({ accounts: editAccounts, prefs: layoutWith(widget.layout) });
        renderHomePhone();
        await panelOf(widget.panel);
        const user = userEvent.setup({ delay: null });
        await user.click(screen.getByRole('button', { name: `${widget.name} actions` }));
        await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Settings…' }));

        const settings = await screen.findByRole('group', { name: `${widget.name} settings` });
        expect(within(settings).getAllByRole('button').length).toBeGreaterThan(2);
        expect(smallControls(settings)).toEqual([]);
        noPopovers(settings);
    });
});

describe('a settings panel on the phone, whoever draws the widget', () => {
    it('draws the Cash flow panel at touch size: Reset, Cancel, Save, the choices and the checkbox', async () => {
        homeStub();
        renderHomePhone();
        await panelOf(/^Cash flow/);
        const user = userEvent.setup({ delay: null });
        await user.click(screen.getByRole('button', { name: 'Cash flow actions' }));
        await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Settings…' }));

        const settings = await screen.findByRole('group', { name: 'Cash flow settings' });
        expect(within(settings).getByRole('button', { name: 'Reset this widget' })).toHaveClass('min-h-control-44px');
        expect(within(settings).getByRole('button', { name: 'Cancel' })).toHaveClass('h-control-48px');
        expect(within(settings).getByRole('button', { name: 'Save' })).toHaveClass('h-control-48px');
        expect(within(settings).getByRole('button', { name: '12' })).toHaveClass('h-control-44px');
        expect(smallControls(settings)).toEqual([]);
        noPopovers(settings);
    });

    it('is unchanged on the desktop: the panel keeps its compact controls', async () => {
        homeStub();
        renderHome();
        const user = userEvent.setup({ delay: null });
        await user.click(await screen.findByRole('button', { name: 'Cash flow actions' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Settings…' }));

        const settings = await screen.findByRole('group', { name: 'Cash flow settings' });
        expect(within(settings).getByRole('button', { name: 'Reset this widget' })).toHaveClass('h-control-28px');
        expect(within(settings).getByRole('button', { name: 'Save' })).toHaveClass('h-control-36px');
        expect(within(settings).getByRole('button', { name: '12' })).toHaveClass('h-control-28px');
    });

    it('chooses a long list of options (Investments\' Allocation) in a sheet, and sends the desktop\'s PUT', async () => {
        const user = userEvent.setup({ delay: null });

        const desktopStub = homeStub({ accounts: editAccounts });
        desktopStub.on('PUT', PUT, saved);
        const desktop = renderHome();
        await user.click(await screen.findByRole('button', { name: 'Investments actions' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Settings…' }));
        const dSettings = await screen.findByRole('group', { name: 'Investments settings' });
        await user.click(within(within(dSettings).getByRole('group', { name: 'Allocation' })).getByRole('button', { name: 'Region' }));
        await user.click(within(dSettings).getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(desktopStub.callsTo('PUT', PUT)).toHaveLength(1));
        const desktopBody = desktopStub.callsTo('PUT', PUT)[0]!.body;
        desktop.unmount();

        const phoneStub = homeStub({ accounts: editAccounts });
        phoneStub.on('PUT', PUT, saved);
        renderHomePhone();
        await panelOf(/^Investments/);
        await user.click(screen.getByRole('button', { name: 'Investments actions' }));
        await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Settings…' }));
        const settings = await screen.findByRole('group', { name: 'Investments settings' });
        noPopovers(settings);
        expect(smallControls(settings)).toEqual([]);
        // Five labels do not fit one row of the touch bar: a picker row names the choice.
        expect(within(settings).queryByRole('group', { name: 'Allocation' })).toBeNull();
        const row = within(settings).getByRole('button', { name: /Allocation/ });
        expect(row).toHaveTextContent('Asset class');
        await user.click(row);
        const sheet = await screen.findByRole('dialog', { name: 'Allocation' });
        expect(within(sheet).getByRole('button', { name: 'Asset class' })).toHaveAttribute('aria-pressed', 'true');
        await user.click(within(sheet).getByRole('button', { name: 'Region' }));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Allocation' })).toBeNull());
        expect(within(settings).getByRole('button', { name: /Allocation/ })).toHaveTextContent('Region');
        await user.click(within(settings).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(phoneStub.callsTo('PUT', PUT)).toHaveLength(1));
        expect(phoneStub.callsTo('PUT', PUT)[0]!.body).toEqual(desktopBody);
    });

    it('chooses the Watchlist\'s categories through a picker row and a sheet, and sends the desktop\'s PUT', async () => {
        const user = userEvent.setup({ delay: null });
        const layout = () => layoutWith({ watchlist: { visible: true, settings: { categoryIds: [] } } });

        const desktopStub = homeStub({ accounts: editAccounts, prefs: layout() });
        desktopStub.on('PUT', PUT, saved);
        const desktop = renderHome();
        await user.click(await screen.findByRole('button', { name: 'Watchlist actions' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Settings…' }));
        const dSettings = await screen.findByRole('group', { name: 'Watchlist settings' });
        await user.click(within(dSettings).getByRole('combobox', { name: 'Add a category' }));
        fireEvent.mouseDown(await screen.findByRole('option', { name: 'Category A' }));
        await user.click(within(dSettings).getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(desktopStub.callsTo('PUT', PUT)).toHaveLength(1));
        const desktopBody = desktopStub.callsTo('PUT', PUT)[0]!.body;
        desktop.unmount();

        const phoneStub = homeStub({ accounts: editAccounts, prefs: layout() });
        phoneStub.on('PUT', PUT, saved);
        renderHomePhone();
        await panelOf(/^Watchlist/);
        await user.click(screen.getByRole('button', { name: 'Watchlist actions' }));
        await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Settings…' }));
        const settings = await screen.findByRole('group', { name: 'Watchlist settings' });
        noPopovers(settings);
        // Nothing is chosen: Save waits for one, as the desktop's does.
        expect(within(settings).getByRole('button', { name: 'Save' })).toBeDisabled();

        const add = within(settings).getByRole('button', { name: 'Add a category…' });
        expect(add).toHaveAttribute('aria-haspopup', 'dialog');
        await user.click(add);
        const sheet = await screen.findByRole('dialog', { name: 'Category' });
        await user.click(await within(sheet).findByRole('button', { name: /Category A/ }));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Category' })).toBeNull());

        expect(await within(settings).findByText('1 of 8')).toBeInTheDocument();
        const remove = within(settings).getByRole('button', { name: 'Remove Category A' });
        expect(remove).toHaveClass('size-control-44px');
        expect(smallControls(settings)).toEqual([]);
        await user.click(within(settings).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(phoneStub.callsTo('PUT', PUT)).toHaveLength(1));
        expect(phoneStub.callsTo('PUT', PUT)[0]!.body).toEqual(desktopBody);
    });

    it('removes a chosen Watchlist category with a 44px Remove', async () => {
        homeStub({ accounts: editAccounts, prefs: layoutWith({ watchlist: { visible: true, settings: { categoryIds: ['cat-a', 'cat-b'] } } }) });
        renderHomePhone();
        await panelOf(/^Watchlist/);
        const user = userEvent.setup({ delay: null });
        await user.click(screen.getByRole('button', { name: 'Watchlist actions' }));
        await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Settings…' }));
        const settings = await screen.findByRole('group', { name: 'Watchlist settings' });

        await user.click(await within(settings).findByRole('button', { name: 'Remove Category A' }));

        expect(within(settings).queryByRole('button', { name: 'Remove Category A' })).toBeNull();
        expect(within(settings).getByRole('button', { name: 'Remove Category B' })).toBeInTheDocument();
        expect(await within(settings).findByText('1 of 8')).toBeInTheDocument();
    });

    it('chooses Cash ahead\'s account through a picker row and a sheet that offers Combined, and sends the desktop\'s PUT', async () => {
        const user = userEvent.setup({ delay: null });
        const forecast = {
            accounts: [forecastOf('acct-checking', 'Checking A')], combined: null, includesEstimates: false,
            overdueOnDay1: 0, excluded: [], rateUnavailable: [],
        };
        const layout = () => layoutWith({ 'cash-forecast': { visible: true } });

        const desktopStub = homeStub({ prefs: layout(), forecast });
        desktopStub.on('PUT', PUT, saved);
        const desktop = renderHome();
        await user.click(await screen.findByRole('button', { name: 'Cash ahead actions' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Settings…' }));
        const dSettings = await screen.findByRole('group', { name: 'Cash ahead settings' });
        await user.selectOptions(within(dSettings).getByRole('combobox', { name: 'Account' }), 'acct-checking');
        await user.click(within(dSettings).getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(desktopStub.callsTo('PUT', PUT)).toHaveLength(1));
        const desktopBody = desktopStub.callsTo('PUT', PUT)[0]!.body;
        desktop.unmount();

        const phoneStub = homeStub({ prefs: layout(), forecast });
        phoneStub.on('PUT', PUT, saved);
        renderHomePhone();
        await panelOf(/^Cash ahead/);
        await user.click(screen.getByRole('button', { name: 'Cash ahead actions' }));
        await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Settings…' }));
        const settings = await screen.findByRole('group', { name: 'Cash ahead settings' });
        noPopovers(settings);
        expect(smallControls(settings)).toEqual([]);

        const row = within(settings).getByRole('button', { name: /Account/ });
        expect(row).toHaveTextContent('Combined');
        expect(row).toHaveAttribute('aria-haspopup', 'dialog');
        await user.click(row);
        const sheet = await screen.findByRole('dialog', { name: 'Account' });
        expect(within(sheet).getByRole('button', { name: 'Combined' })).toHaveAttribute('aria-pressed', 'true');
        await user.click(within(sheet).getByRole('button', { name: 'Checking A' }));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Account' })).toBeNull());
        expect(within(settings).getByRole('button', { name: /Account/ })).toHaveTextContent('Checking A');
        await user.click(within(settings).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(phoneStub.callsTo('PUT', PUT)).toHaveLength(1));
        expect(phoneStub.callsTo('PUT', PUT)[0]!.body).toEqual(desktopBody);
    });

    it('lets Escape in a picker sheet close the sheet alone, not the settings panel behind it', async () => {
        homeStub({ accounts: editAccounts, prefs: layoutWith({ watchlist: { visible: true, settings: { categoryIds: [] } } }) });
        renderHomePhone();
        await panelOf(/^Watchlist/);
        const user = userEvent.setup({ delay: null });
        await user.click(screen.getByRole('button', { name: 'Watchlist actions' }));
        await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Settings…' }));
        const settings = await screen.findByRole('group', { name: 'Watchlist settings' });
        await user.click(within(settings).getByRole('button', { name: 'Add a category…' }));
        const sheet = await screen.findByRole('dialog', { name: 'Category' });

        await user.keyboard('{Escape}');

        await waitFor(() => expect(sheet).not.toBeInTheDocument());
        expect(screen.getByRole('group', { name: 'Watchlist settings' })).toBeInTheDocument();
    });
});
