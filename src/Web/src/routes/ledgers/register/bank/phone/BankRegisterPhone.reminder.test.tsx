import { describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import {
    LARGE_FRACTIONAL, TYPICAL, type BoundaryPosition, type ShapeCurrency,
} from '@/lib/boundaryTestFixtures';
import type { BankRow } from '@/lib/types';
import type { CreateReminderRequest } from '@/lib/types/reminder';

import { BankRegisterPage as DESKTOP } from '../BankRegisterPage';
import { BankRegisterPhone } from './BankRegisterPhone';
import {
    CHECKING, currentStub, groupEntry, installBankPhoneHarness, isSheet, renderAt, row, serve, settled,
    splitLegs,
} from './bankPhoneTestKit';

/**
 * Create reminder on the bank register's phone page: the row sheet's item opens the series editor
 * seeded from the row (`ReminderEditorDialog`, which is the phone's series sheet on this layout),
 * over the register, and a save is the desktop's create request. Mocked at `fetch`. The same
 * scenario is driven on the desktop page and on this one and the requests are compared, over the
 * boundary matrix (a position in a 0-, 2- and 3-place currency) and a split of twenty-five lines
 * whose float sum is inexact. Every name and figure is synthetic.
 */

installBankPhoneHarness();

const CREATE_REMINDER = /\/reminders$/;
const GROUP = 'grp-1';

const CASES: ReadonlyArray<[BoundaryPosition, ShapeCurrency, number]> = [
    [TYPICAL, 'JPY', 1800],
    [TYPICAL, 'USD', 1800],
    [TYPICAL, 'KWD', 1800],
    [LARGE_FRACTIONAL, 'JPY', 1000000],
    [LARGE_FRACTIONAL, 'USD', 999999.99],
    [LARGE_FRACTIONAL, 'KWD', 999999.991],
];
const MATRIX = CASES.map(([p, c, amount]) => [`${p.name} in ${c}`, c, amount] as const);

/** The requests that wrote, as the server would see them. */
const writes = () => currentStub().calls
    .filter((c) => c.method !== 'GET' && !/selection-summary|\/balances$/.test(c.path))
    .map((c) => ({ method: c.method, path: c.path, search: Object.fromEntries(c.search), body: c.body }));

type Layout = 'desktop' | 'phone';

/** Drives one scenario on the desktop page and on the phone page and returns what each sent. */
async function onBothLayouts(drive: (layout: Layout) => Promise<void>) {
    const sent = {} as Record<Layout, ReturnType<typeof writes>>;
    for (const layout of ['desktop', 'phone'] as const) {
        currentStub().calls.splice(0);
        // The reminder editor draws for the stored layout, so it is set for each page.
        window.localStorage.setItem('coffer.layout', layout);
        const view = renderAt({ page: layout === 'phone' ? BankRegisterPhone : DESKTOP });
        await drive(layout);
        await waitFor(() => expect(writes().length).toBeGreaterThanOrEqual(1));
        sent[layout] = writes();
        view.unmount();
    }
    expect(sent.phone).toEqual(sent.desktop);
    return sent.phone;
}

const desktopRow = async (payee: string) =>
    (await screen.findByText(payee)).closest('[role="row"]') as HTMLElement;

/** Taps the first card's Create reminder, on the phone page. */
async function chooseCreateReminder() {
    const [card] = await settled();
    await userEvent.click(within(card!).getByRole('button', { name: /^Actions for / }));
    const items = await screen.findByRole('dialog', { name: /^Actions for / });
    await userEvent.click(within(items).getByRole('button', { name: 'Create reminder' }));
}

const rowOf = (currency: string, amount: number, over: Partial<BankRow> = {}) => row({
    id: 'leg-a', headerId: 'hdr-a', amount: -amount, currencyCode: currency, balanceCurrencyCode: currency, ...over,
});

/**
 * The series editor's own sheet. The sheet that says Loading… is replaced by the editor's while
 * its reads settle, so a dialog found first may be the one that goes: anchor on a field the editor
 * draws (the Frequency group), then look the dialog up again.
 */
async function seriesSheet(
    name: 'Edit reminder' | 'New reminder',
): Promise<HTMLElement> {
    await screen.findByRole('group', { name: 'Frequency' });
    return screen.getByRole('dialog', { name });
}

/** The series editor's own Save, once its sheet has drawn the schedule. */
async function saveSheet() {
    const sheet = await seriesSheet('New reminder');
    const save = within(sheet).getByRole('button', { name: 'Save' });
    await waitFor(() => expect(save).toBeEnabled());
    await userEvent.click(save);
}

describe('Create reminder', () => {
    it('opens the phone series sheet over the register, seeded from the row, with the account shown', async () => {
        serve({ rows: [rowOf('USD', 12.34, { payee: 'Payee 1' })] });
        currentStub().on('POST', CREATE_REMINDER, { id: 'r-new' });
        renderAt();

        await chooseCreateReminder();

        const sheet = await seriesSheet('New reminder');
        expect(isSheet(sheet)).toBe(true);
        // The phone's sheet, not the desktop dialog: a segmented Frequency, no select.
        expect(within(sheet).queryByRole('combobox', { name: 'Frequency' })).toBeNull();
        expect(await within(sheet).findByDisplayValue('Payee 1')).toBeInTheDocument();
        expect(within(sheet).getAllByText('Checking A').length).toBeGreaterThanOrEqual(1);
        // The row sheet that offered it is gone, and nothing was written by opening it.
        expect(screen.queryByRole('dialog', { name: /^Actions for / })).toBeNull();
        expect(writes()).toEqual([]);
    });

    it('closes on Cancel with no write, and the register is as it was', async () => {
        serve({ rows: [rowOf('USD', 12.34)] });
        renderAt();
        await chooseCreateReminder();
        const sheet = await seriesSheet('New reminder');

        await userEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New reminder' })).toBeNull());
        expect(await screen.findByRole('button', { name: 'New transaction' })).toBeInTheDocument();
        expect(writes()).toEqual([]);
    });

    it('opens again from another row after a close, seeded from that row', async () => {
        serve({ rows: [rowOf('USD', 12.34, { payee: 'Payee 1' }), rowOf('USD', 5.67, { id: 'leg-b', headerId: 'hdr-b', payee: 'Payee 2' })] });
        renderAt();
        await chooseCreateReminder();
        const first = await seriesSheet('New reminder');
        await within(first).findByDisplayValue('Payee 1');
        await userEvent.click(within(first).getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New reminder' })).toBeNull());

        const cards = await settled();
        await userEvent.click(within(cards[1]!).getByRole('button', { name: /^Actions for / }));
        const items = await screen.findByRole('dialog', { name: /^Actions for / });
        await userEvent.click(within(items).getByRole('button', { name: 'Create reminder' }));

        const second = await seriesSheet('New reminder');
        expect(await within(second).findByDisplayValue('Payee 2')).toBeInTheDocument();
    });

    it.each(MATRIX)('a save, %s: the desktop\'s one create, equal', async (_n, currency, amount) => {
        serve({ currency, rows: [rowOf(currency, amount)] });
        currentStub().on('POST', CREATE_REMINDER, { id: 'r-new' });

        const [sent] = await onBothLayouts(async (layout) => {
            if (layout === 'desktop') {
                fireEvent.contextMenu(await desktopRow('Payee 1'));
                await userEvent.click(await screen.findByRole('menuitem', { name: 'Create reminder' }));
            } else {
                await chooseCreateReminder();
            }
            await saveSheetOrDialog();
        });

        expect(sent!.method).toBe('POST');
        expect(sent!.path).toMatch(/\/reminders$/);
        expect(sent!.body).toMatchObject({ sourceAccountId: CHECKING, payee: 'Payee 1' });
        const postings = (sent!.body as CreateReminderRequest).postings;
        expect(postings).toHaveLength(1);
        expect(postings[0]).toMatchObject({ amount: -amount });
    });

    it('a split of twenty-five lines of -0.1, whose float sum is inexact, is restated line for line', async () => {
        const legs = splitLegs(GROUP, 'hdr-s', Array.from({ length: 25 }, () => -0.1), { headerAccountNetAmount: -2.5 });
        serve({ entries: [groupEntry(GROUP, legs)], rows: legs });
        currentStub().on('POST', CREATE_REMINDER, { id: 'r-new' });

        const [sent] = await onBothLayouts(async (layout) => {
            if (layout === 'desktop') {
                fireEvent.contextMenu(await desktopRow('Payee 1'));
                await userEvent.click(await screen.findByRole('menuitem', { name: 'Create reminder' }));
            } else {
                const [card] = await settled();
                await userEvent.click(within(card!).getByRole('button', { name: /^Actions for split transaction / }));
                const items = await screen.findByRole('dialog', { name: /^Actions for / });
                await userEvent.click(within(items).getByRole('button', { name: 'Create reminder' }));
            }
            await saveSheetOrDialog();
        });

        expect(sent!.method).toBe('POST');
        expect(sent!.path).toMatch(/\/reminders$/);
        const postings = (sent!.body as { postings?: unknown[] }).postings ?? [];
        expect(postings).toHaveLength(25);
    });
});

/** Save, in the desktop's dialog or the phone's sheet: both are named New reminder. */
async function saveSheetOrDialog() {
    if (window.localStorage.getItem('coffer.layout') === 'phone') return saveSheet();
    const dialog = await screen.findByRole('dialog', { name: 'New reminder' });
    const save = await within(dialog).findByRole('button', { name: 'Save' });
    await waitFor(() => expect(save).toBeEnabled());
    await userEvent.click(save);
}
