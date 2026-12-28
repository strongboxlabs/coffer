import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { FetchStub } from '@/lib/annotations/fetchStub';
import type { BankRow, RegisterEntry } from '@/lib/types';

import { panelOf } from './homePhoneFixtures';
import {
    account, bankRow, CHECKING, homeStub, installHomePhoneHarness, occurrence, renderHomePhone, series, txnEntry,
} from './homePhoneTestKit';

installHomePhoneHarness();

/**
 * The Overview's phone widgets with the screens they open, not stand-ins: Post or skip… and Edit
 * series… (Bills & income) and Review… (To review) open the desktop widgets' own components, which
 * draw as sheets on a phone. Mocked at `fetch`; the stored layout is `phone` and the date is held at
 * Mar 12, 2026. Every name and figure is synthetic.
 */

const SERIES_ROUTE = /\/reminders\/series-m$/;
const SKIP = /\/reminders\/series-m\/skip$/;
const FIRE_BANK = /\/reminders\/series-m\/fire\/bank$/;
const REGISTER_PAGE = /\/transactions$/;
const BANK_PATCH = /\/transactions\/[^/]+$/;
const LATER = '2026-03-15';

const sheetOf = (name: string | RegExp) => screen.findByRole('dialog', { name });
/** A bottom sheet: the same Modal the desktop's dialogs use, seated at the foot of the screen. */
const isSheet = (dialog: HTMLElement) => dialog.className.includes('rounded-t-lg');
const bills = () => panelOf(/^Bills & income/);
const review = () => panelOf(/^To review/);
const rowOf = async (widget: HTMLElement, text: string | RegExp) => (await within(widget).findByText(text)).closest('li') as HTMLElement;

const ACCOUNTS = [
    account({ id: CHECKING, name: 'Account A', accountType: 'bank', needsReviewCount: 1 }),
    account({ id: 'cat-a', name: 'Category A', accountType: 'category', categoryKind: 'expense' }),
];

/** What a bank series' detail is: one posting from Account A to Category A. */
const detail = {
    id: 'series-m', version: 4, kind: 'bank', payee: 'Payee M', memo: null, tags: [], checkNumber: null, action: null,
    rrule: 'FREQ=MONTHLY;BYMONTHDAY=15', startDate: '2026-01-15', endDate: null, nextDueDate: LATER,
    autoCommitDaysBefore: null, isActive: true, isLoanReminder: false, origin: 'manual', sourceAccountId: CHECKING,
    legs: [
        {
            legId: 'leg-a', accountId: CHECKING, accountName: 'Account A', postingIndex: 0, amount: -45, legMemo: null,
            legTags: [], securityId: null, securityTicker: null, quantity: null, unitPrice: null, postingRole: null,
        },
        {
            legId: 'leg-b', accountId: 'cat-a', accountName: 'Category A', postingIndex: 0, amount: 45, legMemo: null,
            legTags: [], securityId: null, securityTicker: null, quantity: null, unitPrice: null, postingRole: null,
        },
    ],
};

/** The reads the screens make over the home page's own. */
function serveScreens(stub: FetchStub, fresh?: BankRow): FetchStub {
    stub
        .on('GET', SERIES_ROUTE, detail)
        .on('GET', /\/frequent-counterparties$/, { accounts: [], categories: [] })
        .on('GET', /\/similar-payees$/, [])
        .on('GET', /\/merge-candidates$/, [])
        .on('POST', SKIP, { occurrenceDate: LATER, nextDueDate: null, skippedEarlierCount: 2, skippedEarlierFrom: '2026-02-15' })
        .on('POST', FIRE_BANK, { headerId: 'h-new', skippedEarlierCount: 0, skippedEarlierFrom: null })
        .on('PATCH', BANK_PATCH, { entries: [] });
    if (fresh !== undefined) stub.on('GET', REGISTER_PAGE, { entries: [txnEntry(fresh).entry] as RegisterEntry[], cursorForOlder: null, cursorForNewer: null });
    return stub;
}

const billsStub = () => serveScreens(homeStub({
    accounts: ACCOUNTS,
    upcoming: [occurrence({ date: LATER, payee: 'Payee M', reminderId: 'series-m' })],
    reminders: [series({ id: 'series-m', payee: 'Payee M', nextDueDate: LATER })],
}));

describe('Post or skip… on the Overview', () => {
    it('opens the occurrence as a sheet; a skip closes it and the Overview prints no notice', async () => {
        const stub = billsStub();
        renderHomePhone();
        const row = await rowOf(await bills(), 'Payee M');

        await userEvent.click(within(row).getByRole('button', { name: 'Post or skip…' }));

        const sheet = await sheetOf('Payee M');
        expect(isSheet(sheet)).toBe(true);
        const skip = await within(sheet).findByRole('button', { name: 'Skip this occurrence' });
        await waitFor(() => expect(skip).toBeEnabled());
        await userEvent.click(skip);

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Payee M' })).toBeNull());
        const skips = stub.callsTo('POST', SKIP);
        expect(skips).toHaveLength(1);
        expect(skips[0]!.body).toEqual({ version: 4, occurrenceDate: LATER });
        // The skip also marked earlier occurrences; the Reminders page prints that, the Overview does not.
        expect(screen.queryByRole('status')).toBeNull();
        expect(stub.unrouted).toEqual([]);
    });

    it('Post sends one fire and closes the sheet', async () => {
        const stub = billsStub();
        renderHomePhone();
        const row = await rowOf(await bills(), 'Payee M');
        await userEvent.click(within(row).getByRole('button', { name: 'Post or skip…' }));
        const sheet = await sheetOf('Payee M');
        const post = await within(sheet).findByRole('button', { name: 'Post' });
        await waitFor(() => expect(post).toBeEnabled());

        await userEvent.click(post);

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Payee M' })).toBeNull());
        expect(stub.callsTo('POST', FIRE_BANK)).toHaveLength(1);
        expect(stub.callsTo('POST', SKIP)).toEqual([]);
        expect(stub.unrouted).toEqual([]);
    });
});

describe('Edit series… on the Overview', () => {
    it('opens the phone series sheet for that series, and Cancel closes it with nothing written', async () => {
        const stub = billsStub();
        renderHomePhone();
        const row = await rowOf(await bills(), 'Payee M');
        await userEvent.click(within(row).getByRole('button', { name: 'Actions for Payee M' }));
        await userEvent.click(within(await sheetOf('Payee M')).getByRole('button', { name: 'Edit series…' }));

        // The sheet that says Loading… is replaced by the editor's: anchor on a field the editor draws, then look again.
        await screen.findByRole('group', { name: 'Frequency' });
        const sheet = screen.getByRole('dialog', { name: 'Edit reminder' });
        expect(isSheet(sheet)).toBe(true);
        // The phone's sheet, not the desktop dialog: a segmented Frequency, no select.
        expect(within(sheet).queryByRole('combobox', { name: 'Frequency' })).toBeNull();
        expect(await within(sheet).findByDisplayValue('Payee M')).toBeInTheDocument();
        await userEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit reminder' })).toBeNull());
        expect(stub.calls.filter((c) => c.method !== 'GET')).toEqual([]);
    });
});

describe('Review… on the Overview', () => {
    const flagged = bankRow({
        id: 'leg-2', headerId: 'h-2', accountId: CHECKING, payee: 'Payee 2', amount: -12.75, needsReview: true,
        origin: 'online_import', providerKey: 'simplefin', version: 3,
    });

    it('opens the bank editor sheet titled Review, and Accept sends the one approve and closes it', async () => {
        const stub = serveScreens(homeStub({ accounts: ACCOUNTS, entries: [txnEntry(flagged)] }), flagged);
        renderHomePhone();
        const row = await rowOf(await review(), 'Payee 2');
        await userEvent.click(within(row).getByRole('button', { name: 'Review…' }));

        const sheet = await sheetOf('Review: Payee 2');
        expect(isSheet(sheet)).toBe(true);
        const accept = await within(sheet).findByRole('button', { name: 'Accept' });
        await waitFor(() => expect(accept).toBeEnabled());
        await userEvent.click(accept);

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Review: Payee 2' })).toBeNull());
        const patches = stub.callsTo('PATCH', BANK_PATCH);
        expect(patches).toHaveLength(1);
        expect(patches[0]!.body).toMatchObject({ approve: true, version: 3 });
        expect(stub.unrouted).toEqual([]);
    });
});
