import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { LAYOUT_STORAGE_KEY, writeLayoutPreference, type LayoutPreference } from '@/lib/layoutMode';
import {
    DESKTOP, HANDSET, NARROW_DESKTOP_WINDOW, TABLET, installScreen, type Screen,
} from '@/lib/layoutModeTestKit';

import { THREE, renderAtReports, serve } from './phone/reportsPhoneTestKit';
import { ReportsRouter } from './ReportsRouter';

/**
 * Which Reports catalog the router draws on which device (ADR-0132, ADR-0135): the phone drawing for a
 * phone device (a coarse pointer and a short side under 600 px), the desktop page everywhere else, and the
 * stored Layout preference over the device. Mocked at `fetch`; every name is synthetic.
 */

const originalMatchMedia = window.matchMedia;

beforeEach(() => {
    vi.stubGlobal('scrollTo', () => {});
    serve(THREE());
});

afterEach(() => {
    writeLayoutPreference('auto');
    window.localStorage.removeItem(LAYOUT_STORAGE_KEY);
    window.matchMedia = originalMatchMedia;
    vi.unstubAllGlobals();
});

/** The phone page has a Menu button (the Go to sheet) and a named region; the desktop page has neither. */
async function expectPhoneReports() {
    expect(await screen.findByRole('button', { name: 'Menu' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { level: 1, name: 'Reports' })).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'Reports' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'More actions for Report A' })).toBeInTheDocument();
}

async function expectDesktopReports() {
    expect(await screen.findByRole('heading', { level: 1, name: 'Reports' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'More actions for Report A' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Reports' })).toBeNull();
}

describe('Reports, with the layout on Automatic', () => {
    it('is drawn as the phone page on a handset', async () => {
        installScreen(HANDSET);
        renderAtReports(ReportsRouter);
        await expectPhoneReports();
    });

    it.each([
        ['a tablet', TABLET],
        ['a narrow window with a fine pointer', NARROW_DESKTOP_WINDOW],
        ['a desktop window', DESKTOP],
    ])('is drawn as the desktop page on %s', async (_name, device) => {
        installScreen(device);
        renderAtReports(ReportsRouter);
        await expectDesktopReports();
    });

    it('is drawn as the desktop page where the browser has no matchMedia', async () => {
        // @ts-expect-error matchMedia is absent in this scenario
        window.matchMedia = undefined;
        renderAtReports(ReportsRouter);
        await expectDesktopReports();
    });
});

describe('the stored Layout preference over the device', () => {
    const cases: Array<[LayoutPreference, string, 'phone' | 'desktop', Screen]> = [
        ['desktop', 'a handset', 'desktop', HANDSET],
        ['phone', 'a desktop window', 'phone', DESKTOP],
        ['phone', 'a tablet', 'phone', TABLET],
        ['auto', 'a handset', 'phone', HANDSET],
    ];

    it.each(cases)('%s on %s draws the %s page', async (preference, _name, expected, device) => {
        installScreen(device);
        writeLayoutPreference(preference);
        renderAtReports(ReportsRouter);
        if (expected === 'phone') await expectPhoneReports();
        else await expectDesktopReports();
    });
});

describe('a window change', () => {
    it('follows the window at once when nothing is open', async () => {
        const setScreen = installScreen(HANDSET);
        renderAtReports(ReportsRouter);
        await expectPhoneReports();

        setScreen(TABLET);
        await expectDesktopReports();

        setScreen(HANDSET);
        await expectPhoneReports();
    });

    it('keeps the phone page while its Go to sheet is open, then follows once it closes', async () => {
        const setScreen = installScreen(HANDSET);
        renderAtReports(ReportsRouter);
        await expectPhoneReports();
        await userEvent.click(screen.getByRole('button', { name: 'Menu' }));
        const sheet = await screen.findByRole('dialog', { name: 'Go to' });

        setScreen(TABLET);

        expect(screen.getByRole('dialog', { name: 'Go to' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Menu' })).toBeInTheDocument();

        await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await expectDesktopReports();
    });

    it('keeps the phone page, and the details being typed, while Edit details is open', async () => {
        const setScreen = installScreen(HANDSET);
        renderAtReports(ReportsRouter);
        await expectPhoneReports();
        await userEvent.click(screen.getByRole('button', { name: 'More actions for Report A' }));
        await userEvent.click(within(await screen.findByRole('dialog', { name: 'Report A' })).getByRole('button', { name: 'Edit details…' }));
        const sheet = await screen.findByRole('dialog', { name: 'Edit details' });
        await userEvent.type(within(sheet).getByLabelText('Name'), ' typed');

        setScreen(TABLET);

        expect(screen.getByRole('dialog', { name: 'Edit details' })).toBeInTheDocument();
        expect(within(screen.getByRole('dialog', { name: 'Edit details' })).getByLabelText('Name')).toHaveValue('Report A typed');
        expect(screen.getByRole('button', { name: 'Menu' })).toBeInTheDocument();

        await userEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await expectDesktopReports();
    });

    it('keeps the phone page while the delete confirm is open, then follows once it closes', async () => {
        const setScreen = installScreen(HANDSET);
        renderAtReports(ReportsRouter);
        await expectPhoneReports();
        await userEvent.click(screen.getByRole('button', { name: 'More actions for Report C' }));
        await userEvent.click(within(await screen.findByRole('dialog', { name: 'Report C' })).getByRole('button', { name: 'Delete' }));
        const confirm = await screen.findByRole('dialog', { name: 'Delete this report?' });

        setScreen(TABLET);

        expect(screen.getByRole('dialog', { name: 'Delete this report?' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Menu' })).toBeInTheDocument();

        await userEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await expectDesktopReports();
    });
});
