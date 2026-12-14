import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { problem, stubFetch, type FetchStub, type StubbedCall } from '@/lib/annotations/fetchStub';
import type {
    AccountSummary, ReminderDetail, ReminderSummary, UpcomingOccurrence,
} from '@/lib/types';

import { ReminderEditorDialog } from './ReminderEditorDialog';
import { ReminderOccurrenceModal } from './ReminderOccurrenceModal';
import { RemindersListPanel } from './RemindersListPanel';
import { RemindersUpcomingPanel } from './RemindersUpcomingPanel';

/**
 * FU-100 (ADR-0126) on the reminders, mocked at `fetch`: the editor's save, the active
 * toggle, skip, restore and post each name the series' version (a body member, or If-Match
 * on a restore), and a refusal for a stale one opens one dialog with three ways out. An
 * action that edits nothing (toggle, skip, restore, post) shows no field table.
 */

const LEDGER = 'ledger-1';
const CHECKING = 'acct-bank';
const RENT = 'cat-rent';

const base = {
    ledgerId: LEDGER, parentId: null, categoryKind: null, currencyCode: 'USD',
    isActive: true, isSystem: false, feedConnectionId: null, needsReviewCount: 0,
    holdingsAccountId: null, isTradeCommission: false, version: 1,
} satisfies Omit<AccountSummary, 'id' | 'name' | 'accountType'>;

const ACCOUNTS: AccountSummary[] = [
    { ...base, id: CHECKING, name: 'Account A', accountType: 'bank' },
    { ...base, id: RENT, name: 'Category A', accountType: 'category', categoryKind: 'expense' },
];

const leg = (accountId: string, accountName: string, amount: number) => ({
    legId: `tleg-${accountName}`, accountId, accountName, postingIndex: 0, amount, legMemo: null, legTags: [],
    securityId: null, securityTicker: null, quantity: null, unitPrice: null, postingRole: null,
});

const DETAIL: ReminderDetail = {
    id: 'r1', version: 4, kind: 'bank', payee: 'Payee A', memo: null, tags: [], checkNumber: null, action: null,
    rrule: 'FREQ=MONTHLY;BYMONTHDAY=1', startDate: '2026-01-01', endDate: null,
    nextDueDate: '2026-11-01', autoCommitDaysBefore: null, isActive: true,
    isLoanReminder: false, origin: 'manual', sourceAccountId: CHECKING,
    legs: [leg(CHECKING, 'Account A', -900), leg(RENT, 'Category A', 900)],
};

const SUMMARY: ReminderSummary = {
    id: 'r1', version: 4, payee: 'Payee A', memo: null, amount: -900,
    rrule: 'FREQ=MONTHLY;BYMONTHDAY=1', startDate: '2026-01-01', endDate: null,
    nextDueDate: '2026-07-01', autoCommitDaysBefore: null, isActive: true,
    isLoanReminder: false, origin: 'manual', currencyCode: 'USD',
};

const OCC: UpcomingOccurrence = {
    date: '2026-11-01', kind: 'reminder', reminderId: 'r1', headerId: null,
    payee: 'Payee A', memo: null, amount: -900, seriesNextDue: '2026-11-01', currencyCode: 'USD',
};

const CONFLICT = 'reminders-version-conflict';
const conflictOf = (current: ReminderDetail | null, currentVersion = 9) => problem(
    409, 'This reminder was changed by someone else.', CONFLICT,
    { entity: 'reminders', entityId: 'r1', currentVersion, current },
);

const ONE = /\/reminders\/r1$/;
const ACTIVE = /\/reminders\/r1\/active$/;
const SKIP = /\/reminders\/r1\/skip$/;
const FIRE_BANK = /\/reminders\/r1\/fire\/bank$/;
const SKIPPED = { occurrenceDate: '2026-11-01', nextDueDate: null, skippedEarlierCount: 0, skippedEarlierFrom: null };

let stub: FetchStub;

beforeEach(() => {
    stub = stubFetch();
    stub
        .on('GET', /\/accounts$/, ACCOUNTS)
        .on('GET', /\/payees$/, [])
        .on('GET', /\/tags$/, [])
        .on('GET', /\/frequent-counterparties$/, { accounts: [], categories: [] })
        .on('GET', /\/similar-payees$/, [])
        .on('GET', /\/merge-candidates$/, []);
});
afterEach(() => {
    vi.unstubAllGlobals();
});

function renderWith(node: React.ReactNode, seed?: (qc: QueryClient) => void) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    seed?.(qc);
    render(<QueryClientProvider client={qc}>{node}</QueryClientProvider>);
    return qc;
}

/** The series is changed by another writer and read again while a form is open. */
async function refetchedMeanwhile(qc: QueryClient, key: readonly unknown[], current: ReminderDetail) {
    stub.on('GET', ONE, current);
    const reads = stub.callsTo('GET', ONE).length;
    await qc.invalidateQueries({ queryKey: key });
    await waitFor(() => expect(stub.callsTo('GET', ONE).length).toBeGreaterThan(reads));
}

const askedDialog = () => screen.findByRole('dialog', { name: /changed while you were editing/ });
const none = () => expect(screen.queryByRole('dialog', { name: /changed while you were editing/ })).toBeNull();
const versionsOf = (calls: StubbedCall[]) => calls.map((c) => (c.body as { version: number }).version);

describe('the reminders list: the active toggle and Skip next', () => {
    beforeEach(() => {
        stub.on('GET', /\/reminders$/, [SUMMARY]);
    });

    it('Disable sends the version the list holds', async () => {
        stub.on('PATCH', ACTIVE, undefined);
        renderWith(<RemindersListPanel ledgerId={LEDGER} canEdit />);

        await userEvent.click(await screen.findByRole('button', { name: 'Disable' }));

        await waitFor(() => expect(stub.callsTo('PATCH', ACTIVE)).toHaveLength(1));
        expect(stub.callsTo('PATCH', ACTIVE)[0]!.body).toEqual({ version: 4, active: false });
        expect(stub.unrouted).toEqual([]);
    });

    it('Skip next sends the version with the occurrence', async () => {
        stub.on('POST', SKIP, SKIPPED);
        renderWith(<RemindersListPanel ledgerId={LEDGER} canEdit />);

        await userEvent.click(await screen.findByRole('button', { name: 'Skip next' }));
        await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Skip occurrence' }));

        await waitFor(() => expect(stub.callsTo('POST', SKIP)).toHaveLength(1));
        expect(stub.callsTo('POST', SKIP)[0]!.body).toEqual({ version: 4, occurrenceDate: '2026-07-01' });
    });

    it('a refusal opens the shared dialog with no field table; Keep mine sends again at the current version', async () => {
        let refuse = true;
        stub.on('PATCH', ACTIVE, () => {
            if (refuse) { refuse = false; return conflictOf({ ...DETAIL, version: 9, isActive: false }); }
            return undefined;
        });
        renderWith(<RemindersListPanel ledgerId={LEDGER} canEdit />);

        await userEvent.click(await screen.findByRole('button', { name: 'Disable' }));
        const asked = await askedDialog();
        expect(asked).toHaveTextContent('This reminder changed while you were editing.');
        expect(within(asked).queryByRole('table')).toBeNull();
        await userEvent.click(within(asked).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(versionsOf(stub.callsTo('PATCH', ACTIVE))).toEqual([4, 9]));
        await waitFor(none);
    });

    it('Use current sends nothing more and reads the list again; Cancel changes nothing', async () => {
        stub.on('PATCH', ACTIVE, () => conflictOf({ ...DETAIL, version: 9, isActive: false }));
        renderWith(<RemindersListPanel ledgerId={LEDGER} canEdit />);

        await userEvent.click(await screen.findByRole('button', { name: 'Disable' }));
        await userEvent.click(within(await askedDialog()).getByRole('button', { name: 'Cancel' }));
        await waitFor(none);
        expect(stub.callsTo('PATCH', ACTIVE)).toHaveLength(1);
        expect(stub.callsTo('GET', /\/reminders$/)).toHaveLength(1);

        await userEvent.click(screen.getByRole('button', { name: 'Disable' }));
        await userEvent.click(within(await askedDialog()).getByRole('button', { name: 'Use current' }));
        await waitFor(() => expect(stub.callsTo('GET', /\/reminders$/)).toHaveLength(2));
        expect(stub.callsTo('PATCH', ACTIVE)).toHaveLength(2);
    });

    it('a series that is gone offers no Keep mine; a second refusal asks again', async () => {
        const refusals = [conflictOf(null)];
        stub.on('PATCH', ACTIVE, () => refusals.shift() ?? undefined);
        renderWith(<RemindersListPanel ledgerId={LEDGER} canEdit />);

        await userEvent.click(await screen.findByRole('button', { name: 'Disable' }));
        const gone = await askedDialog();
        expect(within(gone).queryByRole('button', { name: 'Keep mine' })).toBeNull();
        await userEvent.click(within(gone).getByRole('button', { name: 'Use current' }));
        await waitFor(none);

        const again = [
            conflictOf({ ...DETAIL, version: 9 }, 9),
            conflictOf({ ...DETAIL, version: 12 }, 12),
        ];
        stub.on('PATCH', ACTIVE, () => again.shift() ?? undefined);
        await userEvent.click(screen.getByRole('button', { name: 'Disable' }));
        await userEvent.click(within(await askedDialog()).getByRole('button', { name: 'Keep mine' }));
        await userEvent.click(within(await askedDialog()).getByRole('button', { name: 'Keep mine' }));
        await waitFor(() => expect(versionsOf(stub.callsTo('PATCH', ACTIVE))).toEqual([4, 4, 9, 12]));
    });

    it('a refused Skip next uses the same dialog', async () => {
        stub.on('POST', SKIP, () => conflictOf({ ...DETAIL, version: 9 }));
        renderWith(<RemindersListPanel ledgerId={LEDGER} canEdit />);

        await userEvent.click(await screen.findByRole('button', { name: 'Skip next' }));
        await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Skip occurrence' }));

        const asked = await askedDialog();
        expect(asked).toHaveTextContent('You were about to');
        expect(within(asked).queryByRole('table')).toBeNull();
    });
});

describe('restoring a skipped occurrence from the agenda', () => {
    const today = new Date();
    const TODAY = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const SKIPPED_OCC: UpcomingOccurrence = { ...OCC, date: TODAY, kind: 'skipped' };

    beforeEach(() => {
        stub
            .on('GET', /\/reminders\/upcoming$/, [SKIPPED_OCC])
            .on('GET', ONE, { ...DETAIL, version: 6 });
    });

    it('sends If-Match with the series\' version, read from its detail when no list is held', async () => {
        stub.on('DELETE', SKIP, { occurrenceDate: TODAY, nextDueDate: TODAY });
        renderWith(<RemindersUpcomingPanel ledgerId={LEDGER} canEdit />);

        await userEvent.click(await screen.findByRole('button', { name: /Payee A/ }));

        await waitFor(() => expect(stub.callsTo('DELETE', SKIP)).toHaveLength(1));
        expect(stub.callsTo('DELETE', SKIP)[0]!.headers.get('If-Match')).toBe('"6"');
        expect(stub.callsTo('DELETE', SKIP)[0]!.search.get('occurrenceDate')).toBe(TODAY);
        expect(stub.unrouted).toEqual([]);
    });

    it('reads the series\' version from the server, not from an older reminders list the cache still holds', async () => {
        stub.on('DELETE', SKIP, { occurrenceDate: TODAY, nextDueDate: TODAY });
        // The list was read before this session's own skip moved the series on, and is not on screen.
        renderWith(
            <RemindersUpcomingPanel ledgerId={LEDGER} canEdit />,
            (qc) => qc.setQueryData(['reminders', LEDGER], [{ ...SUMMARY, version: 4 }]),
        );

        await userEvent.click(await screen.findByRole('button', { name: /Payee A/ }));

        await waitFor(() => expect(stub.callsTo('DELETE', SKIP)).toHaveLength(1));
        expect(stub.callsTo('DELETE', SKIP)[0]!.headers.get('If-Match')).toBe('"6"');
    });

    it('a refusal opens the shared dialog; Keep mine restores at the current version', async () => {
        let refuse = true;
        stub.on('DELETE', SKIP, () => {
            if (refuse) { refuse = false; return conflictOf({ ...DETAIL, version: 9 }); }
            return { occurrenceDate: TODAY, nextDueDate: TODAY };
        });
        renderWith(<RemindersUpcomingPanel ledgerId={LEDGER} canEdit />);

        await userEvent.click(await screen.findByRole('button', { name: /Payee A/ }));
        const asked = await askedDialog();
        expect(within(asked).queryByRole('table')).toBeNull();
        await userEvent.click(within(asked).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(stub.callsTo('DELETE', SKIP)).toHaveLength(2));
        expect(stub.callsTo('DELETE', SKIP).map((c) => c.headers.get('If-Match'))).toEqual(['"6"', '"9"']);
    });
});

describe('the occurrence dialog: Skip and Post', () => {
    function renderModal() {
        renderWith(<ReminderOccurrenceModal ledgerId={LEDGER} occ={OCC} onClose={() => {}} onActed={() => {}} />);
    }

    beforeEach(() => {
        stub.on('GET', ONE, DETAIL);
    });

    it('Skip sends the series\' version as the dialog\'s detail read it', async () => {
        stub.on('POST', SKIP, SKIPPED);
        renderModal();

        await userEvent.click(await screen.findByRole('button', { name: 'Skip this occurrence' }));

        await waitFor(() => expect(stub.callsTo('POST', SKIP)).toHaveLength(1));
        expect(stub.callsTo('POST', SKIP)[0]!.body).toEqual({ version: 4, occurrenceDate: '2026-11-01' });
    });

    it('Post names the version the dialog was seeded from, not one a refetch brought in', async () => {
        stub.on('POST', FIRE_BANK, () => conflictOf({ ...DETAIL, version: 9 }));
        const qc = renderWith(
            <ReminderOccurrenceModal ledgerId={LEDGER} occ={OCC} onClose={() => {}} onActed={() => {}} />);
        const post = await screen.findByRole('button', { name: /^post$/i });

        await refetchedMeanwhile(qc, ['reminders', 'detail', LEDGER, 'r1', '2026-11-01'], { ...DETAIL, version: 9 });
        await userEvent.click(post);

        await askedDialog();
        expect(versionsOf(stub.callsTo('POST', FIRE_BANK))).toEqual([4]);
    });

    it('Post sends the version with the occurrence', async () => {
        stub.on('POST', FIRE_BANK, { headerId: 'h-new', skippedEarlierCount: 0, skippedEarlierFrom: null });
        renderModal();

        await userEvent.click(await screen.findByRole('button', { name: /^post$/i }));

        await waitFor(() => expect(stub.callsTo('POST', FIRE_BANK)).toHaveLength(1));
        expect((stub.callsTo('POST', FIRE_BANK)[0]!.body as { version: number }).version).toBe(4);
    });

    it('a refused Post opens the shared dialog with no field table; Keep mine posts at the current version', async () => {
        let refuse = true;
        stub.on('POST', FIRE_BANK, () => {
            if (refuse) { refuse = false; return conflictOf({ ...DETAIL, version: 9 }); }
            return { headerId: 'h-new', skippedEarlierCount: 0, skippedEarlierFrom: null };
        });
        renderModal();

        await userEvent.click(await screen.findByRole('button', { name: /^post$/i }));
        const asked = await askedDialog();
        expect(within(asked).queryByRole('table')).toBeNull();
        await userEvent.click(within(asked).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(versionsOf(stub.callsTo('POST', FIRE_BANK))).toEqual([4, 9]));
    });

    it('a refused Skip: Cancel leaves the dialog and nothing sent again; Use current sends nothing more', async () => {
        stub.on('POST', SKIP, () => conflictOf({ ...DETAIL, version: 9 }));
        renderModal();

        await userEvent.click(await screen.findByRole('button', { name: 'Skip this occurrence' }));
        await userEvent.click(within(await askedDialog()).getByRole('button', { name: 'Cancel' }));
        await waitFor(none);
        expect(screen.getByRole('button', { name: 'Skip this occurrence' })).toBeInTheDocument();
        expect(stub.callsTo('POST', SKIP)).toHaveLength(1);

        await userEvent.click(screen.getByRole('button', { name: 'Skip this occurrence' }));
        await userEvent.click(within(await askedDialog()).getByRole('button', { name: 'Use current' }));
        await waitFor(none);
        expect(stub.callsTo('POST', SKIP)).toHaveLength(2);
    });
});

describe('the series editor\'s save', () => {
    function renderEditor() {
        const onClose = vi.fn();
        renderWith(<ReminderEditorDialog ledgerId={LEDGER} reminderId="r1" onClose={onClose} onSaved={() => {}} />);
        return { onClose };
    }
    // Save once the schedule has been seeded from the series (its start date shows).
    const save = async () => {
        await screen.findByDisplayValue('2026-01-01');
        fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
    };
    const patches = () => stub.callsTo('PATCH', ONE);

    beforeEach(() => {
        stub.on('GET', ONE, DETAIL);
    });

    it('sends the version the editor loaded', async () => {
        stub.on('PATCH', ONE, { ...DETAIL, version: 5 });
        const { onClose } = renderEditor();

        await save();

        await waitFor(() => expect(patches()).toHaveLength(1));
        expect(versionsOf(patches())).toEqual([4]);
        await waitFor(() => expect(onClose).toHaveBeenCalled());
    });

    it('a refetch while the editor is open is not adopted: the save names the version the form was seeded from', async () => {
        stub.on('PATCH', ONE, () => conflictOf({ ...DETAIL, version: 9, endDate: '2027-01-01' }));
        const qc = renderWith(
            <ReminderEditorDialog ledgerId={LEDGER} reminderId="r1" onClose={() => {}} onSaved={() => {}} />);
        await screen.findByDisplayValue('2026-01-01');

        // Another writer sets an end date; the series is read again while this form is open.
        await refetchedMeanwhile(qc, ['reminders', 'detail', LEDGER, 'r1'], { ...DETAIL, version: 9, endDate: '2027-01-01' });
        fireEvent.click(await screen.findByRole('button', { name: 'Save' }));

        // Version 4 goes out with the old schedule, so the refusal reaches the reader.
        const asked = await askedDialog();
        expect(versionsOf(patches())).toEqual([4]);
        expect(within(asked).getAllByRole('rowheader').map((h) => h.textContent)).toEqual(['End date']);
    });

    it('a refusal shows only the fields that differ; Keep mine sends again at the current version', async () => {
        let refuse = true;
        stub.on('PATCH', ONE, () => {
            if (refuse) { refuse = false; return conflictOf({ ...DETAIL, version: 9, endDate: '2027-01-01' }); }
            return { ...DETAIL, version: 10 };
        });
        renderEditor();

        await save();
        const asked = await askedDialog();
        expect(within(asked).getAllByRole('rowheader').map((h) => h.textContent)).toEqual(['End date']);
        expect(within(asked).getByText('2027-01-01')).toBeInTheDocument();
        await userEvent.click(within(asked).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(versionsOf(patches())).toEqual([4, 9]));
    });

    it('Cancel leaves the editor open with the series as it was', async () => {
        stub.on('PATCH', ONE, () => conflictOf({ ...DETAIL, version: 9, endDate: '2027-01-01' }));
        const { onClose } = renderEditor();

        await save();
        await userEvent.click(within(await askedDialog()).getByRole('button', { name: 'Cancel' }));

        await waitFor(none);
        expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
        expect(onClose).not.toHaveBeenCalled();
        expect(patches()).toHaveLength(1);
    });

    it('Use current re-seats the editor from the series as it is, and the next save names its version', async () => {
        const current = { ...DETAIL, version: 9, endDate: '2027-01-01' };
        stub.on('PATCH', ONE, () => conflictOf(current));
        const { onClose } = renderEditor();

        await save();
        // The server now answers reads with the series as it is.
        stub.on('GET', ONE, current);
        await userEvent.click(within(await askedDialog()).getByRole('button', { name: 'Use current' }));
        await waitFor(none);
        expect(patches()).toHaveLength(1);
        expect(onClose).not.toHaveBeenCalled();

        stub.on('PATCH', ONE, { ...DETAIL, version: 10 });
        await save();
        await waitFor(() => expect(versionsOf(patches())).toEqual([4, 9]));
        // The editor was re-seated from the current series: its end date goes back.
        expect((patches()[1]!.body as { endDate: string | null }).endDate).toBe('2027-01-01');
    });

    it('a series that is gone offers no Keep mine, and Use current closes the editor', async () => {
        stub.on('PATCH', ONE, () => conflictOf(null));
        const { onClose } = renderEditor();

        await save();
        const asked = await askedDialog();
        expect(within(asked).queryByRole('button', { name: 'Keep mine' })).toBeNull();
        await userEvent.click(within(asked).getByRole('button', { name: 'Use current' }));

        await waitFor(() => expect(onClose).toHaveBeenCalled());
        expect(patches()).toHaveLength(1);
    });

    it('a second refusal asks again', async () => {
        const refusals = [
            conflictOf({ ...DETAIL, version: 9, endDate: '2027-01-01' }, 9),
            conflictOf({ ...DETAIL, version: 12, endDate: '2027-02-01' }, 12),
        ];
        stub.on('PATCH', ONE, () => refusals.shift() ?? { ...DETAIL, version: 13 });
        renderEditor();

        await save();
        await userEvent.click(within(await askedDialog()).getByRole('button', { name: 'Keep mine' }));
        const second = await askedDialog();
        expect(within(second).getByText('2027-02-01')).toBeInTheDocument();
        await userEvent.click(within(second).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(versionsOf(patches())).toEqual([4, 9, 12]));
    });
});
