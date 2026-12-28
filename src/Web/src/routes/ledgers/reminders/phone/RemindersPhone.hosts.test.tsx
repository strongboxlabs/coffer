import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { FetchStub } from '@/lib/annotations/fetchStub';

import { accountsFor, bankSeries } from './reminderEditorFixtures';
import {
    currentStub, installRemindersHarness, isSheet, occ, renderReminders, serve, series, settledPhone,
    type Role,
} from './remindersPhoneTestKit';

installRemindersHarness();

/**
 * The phone Reminders page with the screens it is given by default (`pageHosts.ts`): Post or skip…
 * and the series editor are the desktop page's own components, which draw as sheets on a phone.
 * The page's own tests stand in for them; these are the page and the real screens together, mocked
 * at `fetch`, with the clock at Thu Dec 24, 2026. Every name and figure is synthetic.
 */

const OCC_ROUTE = (id: string) => new RegExp(`/reminders/${id}$`);
const SKIP = /\/reminders\/series-8\/skip$/;
const FIRE_BANK = /\/reminders\/series-8\/fire\/bank$/;

/** The reads either screen makes, over the page's own (`serve`). */
function serveScreens(stub: FetchStub): void {
    stub
        .on('GET', /\/accounts$/, accountsFor('USD'))
        .on('GET', /\/payees$/, [])
        .on('GET', /\/tags$/, [])
        .on('GET', /\/frequent-counterparties$/, { accounts: [], categories: [] })
        .on('GET', /\/similar-payees$/, [])
        .on('GET', /\/merge-candidates$/, [])
        .on('GET', OCC_ROUTE('series-8'), bankSeries({ id: 'series-8', payee: 'Payee 8' }, -12.34))
        .on('GET', OCC_ROUTE('series-1'), bankSeries({ id: 'series-1', payee: 'Payee 1' }))
        .on('GET', OCC_ROUTE('series-2'), bankSeries({ id: 'series-2', payee: 'Payee 2' }))
        .on('POST', SKIP, { occurrenceDate: '2026-12-24', nextDueDate: null, skippedEarlierCount: 2, skippedEarlierFrom: '2026-11-01' })
        .on('POST', FIRE_BANK, { headerId: 'h-new', skippedEarlierCount: 0, skippedEarlierFrom: null })
        .on('PATCH', OCC_ROUTE('series-1'), { id: 'series-1' })
        .on('POST', /\/reminders$/, { id: 'series-9' });
}

/**
 * The series editor's own sheet. The sheet that says Loading… is replaced by the editor's while
 * its reads settle, so a dialog found first may be the one that goes: anchor on a field the editor
 * draws (the Frequency group, or the Account row of a new series), then look the dialog up again.
 */
async function seriesSheet(
    name: 'Edit reminder' | 'New reminder',
    ready: () => Promise<unknown> = () => screen.findByRole('group', { name: 'Frequency' }),
): Promise<HTMLElement> {
    await ready();
    return screen.getByRole('dialog', { name });
}
const accountRow = () => screen.findByRole('button', { name: /Posts from/ });

const OWNED = [series('series-1'), series('series-2')];

async function openUpcoming(role: Role = 'owner', opts: Parameters<typeof renderReminders>[1] = {}) {
    renderReminders('phone', opts);
    await settledPhone(role);
    await screen.findByRole('group', { name: 'Reminders in December 2026' });
}

async function openList() {
    renderReminders('phone');
    await settledPhone();
    await userEvent.click(screen.getByRole('button', { name: 'List' }));
}

describe('Post or skip… from the Upcoming tab', () => {
    it('opens the occurrence as a sheet, and a skip prints the catch-up notice under the month', async () => {
        serveScreens(serve({ reminders: OWNED, occurrences: [occ('series-8', '2026-12-24')] }));
        await openUpcoming();

        await userEvent.click(within(screen.getByRole('region', { name: /^Reminders on / })).getAllByRole('button')[0]!);

        const sheet = await screen.findByRole('dialog', { name: 'Payee 8' });
        expect(isSheet(sheet)).toBe(true);
        const skip = await within(sheet).findByRole('button', { name: 'Skip this occurrence' });
        await waitFor(() => expect(skip).toBeEnabled());
        await userEvent.click(skip);

        const notice = await screen.findByRole('status');
        expect(notice).toHaveTextContent('Skipped. Also marked 2 earlier occurrences as skipped (back to Nov 1, 2026).');
        expect(screen.queryByRole('dialog', { name: 'Payee 8' })).toBeNull();
        const skips = currentStub().callsTo('POST', SKIP);
        expect(skips).toHaveLength(1);
        expect(skips[0]!.body).toEqual({ version: 4, occurrenceDate: '2026-12-24' });
        expect(currentStub().unrouted).toEqual([]);
    });

    it('Post sends one fire, closes the sheet, and prints no notice when nothing was behind', async () => {
        serveScreens(serve({ reminders: OWNED, occurrences: [occ('series-8', '2026-12-24')] }));
        await openUpcoming();
        await userEvent.click(within(screen.getByRole('region', { name: /^Reminders on / })).getAllByRole('button')[0]!);
        const sheet = await screen.findByRole('dialog', { name: 'Payee 8' });
        const post = await within(sheet).findByRole('button', { name: 'Post' });
        await waitFor(() => expect(post).toBeEnabled());

        await userEvent.click(post);

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Payee 8' })).toBeNull());
        expect(currentStub().callsTo('POST', FIRE_BANK)).toHaveLength(1);
        expect(currentStub().callsTo('POST', SKIP)).toEqual([]);
        expect(screen.queryByRole('status')).toBeNull();
        expect(currentStub().unrouted).toEqual([]);
    });
});

describe('the series editor', () => {
    it('Edit on a series card opens the phone series sheet, and a save reads the list again and closes it', async () => {
        const stub = serve({ reminders: OWNED });
        serveScreens(stub);
        await openList();
        await userEvent.click(await screen.findByRole('button', { name: 'Actions for Payee 1' }));
        await userEvent.click(within(await screen.findByRole('dialog', { name: 'Payee 1' })).getByRole('button', { name: 'Edit' }));

        const sheet = await seriesSheet('Edit reminder');
        expect(isSheet(sheet)).toBe(true);
        // The phone's sheet, not the desktop dialog: a segmented Frequency, no select.
        expect(within(sheet).queryByRole('combobox', { name: 'Frequency' })).toBeNull();
        await within(sheet).findByDisplayValue('Payee 1');
        const reads = stub.callsTo('GET', /\/reminders$/).length;

        await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(stub.callsTo('PATCH', OCC_ROUTE('series-1'))).toHaveLength(1));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit reminder' })).toBeNull());
        await waitFor(() => expect(stub.callsTo('GET', /\/reminders$/).length).toBeGreaterThan(reads));
        expect(stub.unrouted).toEqual([]);
    });

    it('New reminder opens the sheet at its Account row, and Cancel leaves the list as it was', async () => {
        const stub = serve({ reminders: OWNED });
        serveScreens(stub);
        await openList();

        await userEvent.click(await screen.findByRole('button', { name: 'New reminder' }));

        const sheet = await seriesSheet('New reminder', accountRow);
        expect(isSheet(sheet)).toBe(true);
        await userEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New reminder' })).toBeNull());
        expect(stub.calls.filter((c) => c.method !== 'GET')).toEqual([]);
    });

    it('?reminder= opens that series in the sheet for an owner, and closing it leaves the page', async () => {
        const stub = serve({ reminders: OWNED });
        serveScreens(stub);
        await openUpcoming('owner', { search: '?reminder=series-2' });

        const sheet = await seriesSheet('Edit reminder');
        expect(isSheet(sheet)).toBe(true);
        await within(sheet).findByDisplayValue('Payee 2');
        await userEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit reminder' })).toBeNull());
        expect(screen.getByRole('group', { name: 'Reminders in December 2026' })).toBeInTheDocument();
    });
});
