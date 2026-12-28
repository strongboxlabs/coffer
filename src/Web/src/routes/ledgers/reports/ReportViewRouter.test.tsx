import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { LAYOUT_STORAGE_KEY, writeLayoutPreference, type LayoutPreference } from '@/lib/layoutMode';
import {
    DESKTOP, HANDSET, NARROW_DESKTOP_WINDOW, TABLET, installScreen, type Screen,
} from '@/lib/layoutModeTestKit';

import { HOME_MORTGAGE, mortgageSchedule } from './loan/loanTestFixtures';
import { installFrameHarness } from './phone/frameTestKit';
import { renderView } from './phone/kinds/kindsTestKit';
import { findCatalogReport } from './catalog';
import { ReportViewRouter } from './ReportViewRouter';

/**
 * Which report view the router draws on which device (ADR-0132, ADR-0135): the phone drawing for a phone
 * device (a coarse pointer and a short side under 600 px) picked by the spec's kind, the desktop's
 * `ReportView` everywhere else, and the stored Layout preference over the device. Mocked at `fetch`; every
 * name is synthetic.
 */

installFrameHarness();

const originalMatchMedia = window.matchMedia;

beforeEach(() => {
    vi.stubGlobal('scrollTo', () => {});
});

afterEach(() => {
    writeLayoutPreference('auto');
    window.localStorage.removeItem(LAYOUT_STORAGE_KEY);
    window.matchMedia = originalMatchMedia;
});

const LAST_3 = 'kind=transactions&dateMode=Sliding&windowCount=3&windowUnit=Month&windowAlign=true';
const QUARTERLY = 'measure=Spending&groupBy=Category&bucket=Quarter&dateMode=Sliding&windowCount=1&windowUnit=Year&windowAlign=true';

const view = (search: string) => renderView(ReportViewRouter, search, {
    routes: (stub) => stub.on('GET', /\/reports\/loan-schedule$/, () => mortgageSchedule()),
});

/** The phone's report frame has a More button (its actions sheet); the desktop's header has an Export menu and no More. */
async function expectPhoneView(title: string) {
    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'More' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Export' })).toBeNull();
}

async function expectDesktopView(title: string) {
    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Export' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
}

describe('a report view, with the layout on Automatic', () => {
    it('is drawn as the phone view on a handset', async () => {
        installScreen(HANDSET);
        view(QUARTERLY);
        await expectPhoneView('Income and Expenses');
    });

    it.each([
        ['a tablet', TABLET],
        ['a narrow window with a fine pointer', NARROW_DESKTOP_WINDOW],
        ['a desktop window', DESKTOP],
    ])('is drawn as the desktop view on %s', async (_name, device) => {
        installScreen(device);
        view(QUARTERLY);
        await expectDesktopView('Income and Expenses');
    });

    it('is drawn as the desktop view where the browser has no matchMedia', async () => {
        // @ts-expect-error matchMedia is absent in this scenario
        window.matchMedia = undefined;
        view(QUARTERLY);
        await expectDesktopView('Income and Expenses');
    });
});

describe('the stored Layout preference over the device', () => {
    const cases: Array<[LayoutPreference, string, 'phone' | 'desktop', Screen]> = [
        ['desktop', 'a handset', 'desktop', HANDSET],
        ['phone', 'a desktop window', 'phone', DESKTOP],
        ['phone', 'a tablet', 'phone', TABLET],
        ['auto', 'a handset', 'phone', HANDSET],
    ];

    it.each(cases)('%s on %s draws the %s view', async (preference, _name, expected, device) => {
        installScreen(device);
        writeLayoutPreference(preference);
        view(QUARTERLY);
        if (expected === 'phone') await expectPhoneView('Income and Expenses');
        else await expectDesktopView('Income and Expenses');
    });
});

describe('the phone picks its view by the spec\'s kind', () => {
    const KINDS = [
        'transactions', 'net-worth', 'balances', 'portfolio', 'allocation', 'gains', 'investment-income', 'returns',
        'holdings-performance', 'loan-schedule',
    ];

    it.each(KINDS)('draws %s as that report, in the phone frame', async (kind) => {
        installScreen(HANDSET);
        view(`kind=${kind}`);
        await expectPhoneView(findCatalogReport(kind)!.name);
    });

    it('draws a spec with no kind as Income and Expenses, as the desktop does', async () => {
        installScreen(HANDSET);
        view(QUARTERLY);
        await expectPhoneView('Income and Expenses');
        expect(await screen.findByText('Nothing in this range. Widen the range, or change the measure.')).toBeInTheDocument();
    });

    it('draws the Transactions list of its own view, not the aggregation\'s', async () => {
        installScreen(HANDSET);
        view(LAST_3);
        await expectPhoneView('Transactions');
        expect(await screen.findByText('Nothing in this range. Widen the range.')).toBeInTheDocument();
    });
});

describe('a loan register\'s Loan schedule link on a phone', () => {
    it('opens the phone Loan schedule: the loan, its figures and its schedule, in the report frame', async () => {
        installScreen(HANDSET);
        view(`kind=loan-schedule&loanAccountId=${HOME_MORTGAGE}`);
        await expectPhoneView('Loan schedule');
        // The phone view's own parts: the loan as a choice row, and the figures as a stat grid.
        expect(await screen.findByRole('group', { name: 'The loan at a glance' })).toBeInTheDocument();
        expect(screen.getAllByText('Home Mortgage').length).toBeGreaterThan(0);
        expect(screen.getByRole('button', { name: /Loan/ })).toBeInTheDocument();
    });

    it('opens the desktop Loan schedule page on a desktop window', async () => {
        installScreen(DESKTOP);
        view(`kind=loan-schedule&loanAccountId=${HOME_MORTGAGE}`);
        await expectDesktopView('Loan schedule');
        expect(screen.getByRole('button', { name: 'Export' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
    });
});

describe('a window change', () => {
    it('follows the window at once when nothing is open', async () => {
        const setScreen = installScreen(HANDSET);
        view(QUARTERLY);
        await expectPhoneView('Income and Expenses');

        expect(screen.getByRole('button', { name: 'More' })).toBeInTheDocument();
        setScreen(TABLET);
        await waitFor(() => expect(screen.queryByRole('button', { name: 'More' })).toBeNull());
        await expectDesktopView('Income and Expenses');

        setScreen(HANDSET);
        await expectPhoneView('Income and Expenses');
    });

    it('keeps the phone view while its actions sheet is open, then follows once it closes', async () => {
        const user = userEvent.setup();
        const setScreen = installScreen(HANDSET);
        view(QUARTERLY);
        await expectPhoneView('Income and Expenses');
        await user.click(screen.getByRole('button', { name: 'More' }));
        const sheet = await screen.findByRole('dialog');

        setScreen(TABLET);

        // Held: the sheet and the phone frame behind it stay as they were.
        expect(screen.getByRole('dialog')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'More' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Export' })).toBeNull();

        await user.click(within(sheet).getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await expectDesktopView('Income and Expenses');
    });
});
