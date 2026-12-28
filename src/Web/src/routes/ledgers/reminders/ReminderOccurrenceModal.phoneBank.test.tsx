import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { findConflictSheet } from '@/components/conflict/conflictSheetFixtures';
import { popsDuring, pressBack } from '@/components/ui/sheetHistoryTestKit';
import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { LARGE_FRACTIONAL, TYPICAL, type BoundaryPosition, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { formatLedgerDate } from '@/lib/dates';
import { formatSignedAmount } from '@/lib/money';
import type { AccountSummary, ReminderDetail, UpcomingOccurrence } from '@/lib/types';
import type { FireBankReminderRequest } from '@/lib/types/reminder';

import { ReminderOccurrenceModal } from './ReminderOccurrenceModal';

/**
 * Post or skip… on the phone layout, a bank occurrence and a managed loan payment (ADR-0134 D6): the
 * phone bank editor sheet prefilled from the template, with the catch-up note and a refused
 * action's line above the fields and Skip, Cancel and Post in the footer as one pending group; the
 * loan payment as a read-only sheet in the same frame. What Post and Skip send is the desktop
 * dialog's, over the boundary matrix. Mocked at `fetch`. Every name and figure is synthetic.
 */

const LEDGER = 'ledger-1';
const CHECKING = 'acct-bank';
const CATEGORY_A = 'cat-a';
const CATEGORY_B = 'cat-b';
const LOAN = 'acct-loan';
const PARENT = 'cat-parent';
const INTEREST = 'cat-interest';
const ESCROW = 'cat-escrow';

const accountsIn = (currency: string): AccountSummary[] => {
    const base = {
        ledgerId: LEDGER, parentId: null, categoryKind: null, currencyCode: currency,
        isActive: true, isSystem: false, feedConnectionId: null, needsReviewCount: 0,
        holdingsAccountId: null, isTradeCommission: false, version: 1,
    } satisfies Omit<AccountSummary, 'id' | 'name' | 'accountType'>;
    return [
        { ...base, id: CHECKING, name: 'Checking A', accountType: 'bank' },
        { ...base, id: LOAN, name: 'Loan A', accountType: 'loan' },
        { ...base, id: PARENT, name: 'Housing A', accountType: 'category', categoryKind: 'expense' },
        { ...base, id: CATEGORY_A, name: 'Category A', accountType: 'category', categoryKind: 'expense' },
        { ...base, id: CATEGORY_B, name: 'Category B', accountType: 'category', categoryKind: 'expense' },
        { ...base, id: INTEREST, name: 'Interest A', accountType: 'category', categoryKind: 'expense', parentId: PARENT },
        { ...base, id: ESCROW, name: 'Escrow A', accountType: 'category', categoryKind: 'expense', parentId: PARENT },
    ];
};

type Line = { counterparty: string; counterpartyName: string; amount: number; memo?: string };

/** A bank template: each line pairs a source-side leg with its counterpart, at its own index. */
const bankDetail = (lines: readonly Line[], over: Partial<ReminderDetail> = {}): ReminderDetail => ({
    id: 'r1', version: 4, kind: 'bank', payee: 'Payee A', memo: null, tags: [], checkNumber: null, action: null,
    rrule: 'FREQ=MONTHLY;BYMONTHDAY=1', startDate: '2026-01-01', endDate: null,
    nextDueDate: '2026-11-01', autoCommitDaysBefore: null, isActive: true,
    isLoanReminder: false, origin: 'manual', sourceAccountId: CHECKING,
    legs: lines.flatMap((l, i) => [
        {
            legId: `src-${i}`, accountId: CHECKING, accountName: 'Checking A', postingIndex: i, amount: l.amount,
            legMemo: l.memo ?? null, legTags: [], securityId: null, securityTicker: null, quantity: null,
            unitPrice: null, postingRole: null,
        },
        {
            legId: `cp-${i}`, accountId: l.counterparty, accountName: l.counterpartyName, postingIndex: i,
            amount: -l.amount, legMemo: null, legTags: [], securityId: null, securityTicker: null,
            quantity: null, unitPrice: null, postingRole: null,
        },
    ]),
    ...over,
});

const ONE = (amount: number): ReminderDetail => bankDetail([
    { counterparty: CATEGORY_A, counterpartyName: 'Category A', amount: -amount },
]);
const SPLIT = (amounts: readonly number[]): ReminderDetail => bankDetail(
    amounts.map((amount, i) => ({
        counterparty: i % 2 === 0 ? CATEGORY_A : CATEGORY_B,
        counterpartyName: i % 2 === 0 ? 'Category A' : 'Category B',
        amount: -amount,
    })),
);

/** A managed loan payment: the loan's principal, interest and escrow legs against checking. */
const LOAN_LEGS: readonly Line[] = [
    { counterparty: LOAN, counterpartyName: 'Loan A', amount: -1000 },
    { counterparty: INTEREST, counterpartyName: 'Interest A', amount: -100 },
    { counterparty: ESCROW, counterpartyName: 'Escrow A', amount: -10 },
];
const loanDetail = (lines: readonly Line[] = LOAN_LEGS): ReminderDetail =>
    bankDetail(lines, { isLoanReminder: true, payee: 'Payee B' });

const OCC: UpcomingOccurrence = {
    date: '2026-11-01', kind: 'reminder', reminderId: 'r1', headerId: null,
    payee: 'Payee A', memo: null, amount: -1800, seriesNextDue: '2026-11-01',
};
const BEHIND: UpcomingOccurrence = { ...OCC, seriesNextDue: '2026-09-01' };

const SKIP = /\/reminders\/r1\/skip$/;
const FIRE_BANK = /\/reminders\/r1\/fire\/bank$/;

let stub: FetchStub;

function serve(detail: ReminderDetail, currency = 'USD') {
    stub
        .on('GET', /\/accounts$/, accountsIn(currency))
        .on('GET', /\/payees$/, [])
        .on('GET', /\/tags$/, [])
        .on('GET', /\/reminders\/r1$/, detail)
        .on('GET', /\/frequent-counterparties$/, { accounts: [], categories: [] })
        .on('GET', /\/similar-payees$/, [])
        .on('GET', /\/merge-candidates$/, [])
        .on('POST', SKIP, { occurrenceDate: '2026-11-01', nextDueDate: null, skippedEarlierCount: 0, skippedEarlierFrom: null })
        .on('POST', FIRE_BANK, { headerId: 'h-new', skippedEarlierCount: 0, skippedEarlierFrom: null });
}

function renderModal(occ: UpcomingOccurrence = OCC) {
    const onClose = vi.fn();
    const onActed = vi.fn();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
        <QueryClientProvider client={queryClient}>
            <ReminderOccurrenceModal ledgerId={LEDGER} occ={occ} onClose={onClose} onActed={onActed} />
        </QueryClientProvider>,
    );
    return { onClose, onActed };
}

const depth = () => (window.history.state as { __cofferSheet?: number } | null)?.__cofferSheet ?? 0;
const writes = () => stub.calls.filter((c) => c.method !== 'GET');
const post = () => screen.findByRole('button', { name: 'Post' });
const sheet = () => screen.getByRole('dialog', { name: /^Payee [AB]$/ });
const plain = (s: string | null | undefined) => s?.replace(/\u00a0/g, ' ').replace(/\u2212/g, '-') ?? '';

beforeEach(() => {
    stub = stubFetch();
    window.localStorage.setItem('coffer.layout', 'phone');
});
afterEach(() => {
    window.localStorage.removeItem('coffer.layout');
    vi.unstubAllGlobals();
});

describe('Post or skip… on the phone layout: a bank occurrence sheet', () => {
    it('is titled by the payee, with the date, signed amount and account under it, and its fields prefilled', async () => {
        serve(ONE(18));
        renderModal({ ...OCC, amount: -18 });

        const button = await post();
        await waitFor(() => expect(button).toBeEnabled());
        expect(sheet()).toHaveTextContent(
            `${formatLedgerDate(OCC.date)} · ${formatSignedAmount(-18, 'USD')} · Checking A`,
        );
        expect((screen.getByLabelText('Payee') as HTMLInputElement).value).toBe('Payee A');
        expect((screen.getByLabelText('Date') as HTMLInputElement).value).toBe(OCC.date);
        expect(depth()).toBe(1);
        expect(stub.unrouted).toEqual([]);
    });

    it('prints the catch-up note first in the body, and none when nothing is behind', async () => {
        serve(ONE(18));
        renderModal(BEHIND);

        await post();
        const note = screen.getByText(/^Posting or skipping also marks earlier un-acted occurrences/);
        expect(note).toHaveTextContent('(back to ' + formatLedgerDate('2026-09-01') + ') as skipped.');
        expect(note.parentElement!.firstElementChild).toBe(note);
        expect(sheet()).toContainElement(note.closest('.overflow-y-auto') as HTMLElement);

        cleanup();
        renderModal(OCC);
        await post();
        expect(screen.queryByText(/earlier un-acted occurrences/)).toBeNull();
    });

    it('draws a split as line cards and the total, with Skip, Cancel and Post in the footer', async () => {
        serve(SPLIT([11, 7]));
        renderModal();

        await post();
        const cards = within(sheet()).getAllByRole('button', { name: /^Split line \d+,/ });
        expect(cards).toHaveLength(2);
        expect(plain(cards[0]!.textContent)).toContain('Category A');
        expect(plain(cards[1]!.textContent)).toContain('Category B');
        const footer = screen.getByRole('button', { name: 'Skip this occurrence' }).closest('.border-t') as HTMLElement;
        expect(within(footer).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
        expect(within(footer).getByRole('button', { name: 'Post' })).toBeInTheDocument();
    });

    it('Skip skips, with the series\' version, and reports no notice when nothing was behind', async () => {
        serve(ONE(18));
        const { onClose, onActed } = renderModal();
        await post();

        await userEvent.click(screen.getByRole('button', { name: 'Skip this occurrence' }));

        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        const skips = stub.callsTo('POST', SKIP);
        expect(skips).toHaveLength(1);
        expect(skips[0]!.body).toEqual({ version: 4, occurrenceDate: OCC.date });
        expect(onActed).toHaveBeenCalledWith(null);
        expect(stub.callsTo('POST', FIRE_BANK)).toEqual([]);
    });

    it('Post reports the catch-up notice it makes and closes', async () => {
        serve(ONE(18));
        stub.on('POST', FIRE_BANK, { headerId: 'h-new', skippedEarlierCount: 2, skippedEarlierFrom: '2026-09-01' });
        const { onClose, onActed } = renderModal(BEHIND);
        const button = await post();
        await waitFor(() => expect(button).toBeEnabled());

        fireEvent.click(button);

        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        expect(onActed).toHaveBeenCalledWith(
            `Posted. Also marked 2 earlier occurrences as skipped (back to ${formatLedgerDate('2026-09-01')}).`,
        );
    });

    it('a refused Post prints the server\'s line above the fields, after the note, and scrolls the form to its top', async () => {
        serve(ONE(18));
        stub.on('POST', FIRE_BANK, problem(422, 'That occurrence was skipped; un-skip it before firing.'));
        renderModal(BEHIND);
        const button = await post();
        await waitFor(() => expect(button).toBeEnabled());
        const body = screen.getByText('Payee').closest('.overflow-y-auto') as HTMLElement;
        body.scrollTop = 240;

        fireEvent.click(button);

        const line = await screen.findByRole('alert');
        expect(line).toHaveTextContent('That occurrence was skipped; un-skip it before firing.');
        const note = screen.getByText(/^Posting or skipping also marks earlier/);
        expect(note.nextElementSibling).toBe(line);
        expect(line.parentElement!.firstElementChild).toBe(note);
        await waitFor(() => expect(body.scrollTop).toBe(0));
        expect(depth()).toBe(1);
        // The footer does not say it a second time.
        expect(within(screen.getByRole('button', { name: 'Skip this occurrence' }).closest('.border-t') as HTMLElement)
            .queryByRole('alert')).toBeNull();
    });

    it('holds Skip, Cancel, Close and Post as one group while a Post is in flight, and Post reads Posting…', async () => {
        serve(ONE(18));
        stub.on('POST', FIRE_BANK, new Promise(() => {}));
        renderModal();
        const button = await post();
        await waitFor(() => expect(button).toBeEnabled());

        fireEvent.click(button);

        await waitFor(() => expect(screen.getByRole('button', { name: 'Posting…' })).toBeInTheDocument());
        for (const name of ['Skip this occurrence', 'Cancel', 'Close']) {
            expect(screen.getByRole('button', { name })).toHaveAttribute('aria-disabled', 'true');
        }
        // A press on a held button sends nothing more.
        await userEvent.click(screen.getByRole('button', { name: 'Skip this occurrence' }));
        expect(stub.callsTo('POST', SKIP)).toEqual([]);
        expect(stub.callsTo('POST', FIRE_BANK)).toHaveLength(1);
    });

    it('holds the same group while a Skip is in flight, and Post still reads Post', async () => {
        serve(ONE(18));
        stub.on('POST', SKIP, new Promise(() => {}));
        renderModal();
        const button = await post();
        await waitFor(() => expect(button).toBeEnabled());

        await userEvent.click(screen.getByRole('button', { name: 'Skip this occurrence' }));

        await waitFor(() => expect(screen.getByRole('button', { name: 'Post' })).toHaveAttribute('aria-disabled', 'true'));
        expect(screen.getByRole('button', { name: 'Cancel' })).toHaveAttribute('aria-disabled', 'true');
        expect(screen.queryByRole('button', { name: 'Posting…' })).toBeNull();
    });

    it('closes on Back with no question and sends nothing', async () => {
        serve(ONE(18));
        const { onClose } = renderModal();
        await post();

        await pressBack();

        expect(onClose).toHaveBeenCalledTimes(1);
        expect(writes()).toEqual([]);
    });
});

describe('Post or skip… on the phone layout: a managed loan payment sheet', () => {
    it('is read-only: the banner, each leg with its signed amount, a Total, and no fields', async () => {
        serve(loanDetail());
        renderModal({ ...OCC, payee: 'Payee B', amount: -1110 });

        const button = await post();
        await waitFor(() => expect(button).toBeEnabled());
        const dialog = screen.getByRole('dialog', { name: 'Payee B' });
        expect(dialog).toHaveTextContent('Managed loan payment.');
        expect(dialog).toHaveTextContent('so it\'s shown read-only');
        const rows = within(dialog).getAllByRole('listitem').map((li) => plain(li.textContent));
        expect(rows).toEqual([
            `Loan A${plain(formatSignedAmount(-1000, 'USD'))}`,
            `Housing A/Interest A${plain(formatSignedAmount(-100, 'USD'))}`,
            `Housing A/Escrow A${plain(formatSignedAmount(-10, 'USD'))}`,
            `Total${plain(formatSignedAmount(-1110, 'USD'))}`,
        ]);
        // Settled: the legs are on screen, so a missing field is a missing field.
        expect(within(dialog).queryByLabelText('Payee')).toBeNull();
        expect(within(dialog).queryByLabelText('Amount')).toBeNull();
        expect(within(dialog).queryByRole('textbox')).toBeNull();
        expect(depth()).toBe(1);
        expect(screen.getAllByRole('dialog')).toEqual([dialog]);
        expect(stub.unrouted).toEqual([]);
    });

    it('draws every leg and the Total as a 52px row', async () => {
        serve(loanDetail());
        renderModal({ ...OCC, payee: 'Payee B', amount: -1110 });

        const button = await post();
        await waitFor(() => expect(button).toBeEnabled());
        const rows = within(screen.getByRole('dialog', { name: 'Payee B' })).getAllByRole('listitem');
        expect(rows).toHaveLength(4);
        for (const row of rows) {
            expect(row).toHaveClass('min-h-fixed-52px');
            expect(row).not.toHaveClass('min-h-control-44px');
        }
    });

    it('carries the catch-up note first and has Skip, Cancel and Post in the footer', async () => {
        serve(loanDetail());
        renderModal({ ...BEHIND, payee: 'Payee B', amount: -1110 });

        await post();
        const note = screen.getByText(/^Posting or skipping also marks earlier un-acted occurrences/);
        expect(note.parentElement!.firstElementChild).toBe(note);
        const skip = screen.getByRole('button', { name: 'Skip this occurrence' });
        expect(skip).toHaveClass('w-full');
        const footer = skip.closest('.border-t') as HTMLElement;
        expect(within(footer).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    });

    it('Post fires the template\'s legs, Skip skips, and a held press is one group', async () => {
        serve(loanDetail());
        stub.on('POST', FIRE_BANK, new Promise(() => {}));
        renderModal({ ...OCC, payee: 'Payee B', amount: -1110 });
        const button = await post();
        await waitFor(() => expect(button).toBeEnabled());

        fireEvent.click(button);

        await waitFor(() => expect(screen.getByRole('button', { name: 'Posting…' })).toBeInTheDocument());
        expect(screen.getByRole('button', { name: 'Skip this occurrence' })).toHaveAttribute('aria-disabled', 'true');
        expect(screen.getByRole('button', { name: 'Cancel' })).toHaveAttribute('aria-disabled', 'true');
        expect(stub.callsTo('POST', FIRE_BANK)).toHaveLength(1);
    });

    it('Skip skips a loan payment with the series\' version', async () => {
        serve(loanDetail());
        const { onClose } = renderModal({ ...OCC, payee: 'Payee B', amount: -1110 });
        await post();

        await userEvent.click(screen.getByRole('button', { name: 'Skip this occurrence' }));

        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        expect(stub.callsTo('POST', SKIP)[0]!.body).toEqual({ version: 4, occurrenceDate: OCC.date });
    });

    it('closes on Back with no question and sends nothing', async () => {
        serve(loanDetail());
        const { onClose } = renderModal({ ...OCC, payee: 'Payee B', amount: -1110 });
        await post();

        await pressBack();

        expect(onClose).toHaveBeenCalledTimes(1);
        expect(writes()).toEqual([]);
    });
});

// A write refused because the series moved asks as the phone's sheet over the sheet whose Post
// or Skip it answers (design frame 30), for the bank sheet and the loan sheet alike.
describe('Post or skip… on the phone layout: a version conflict over a bank or loan sheet', () => {
    const TITLE = 'This reminder changed while you were editing.';
    const refused = () => problem(
        409, 'This reminder was changed by someone else.', 'reminders-version-conflict',
        { entity: 'reminders', entityId: 'r1', currentVersion: 9, current: { ...ONE(18), version: 9 } },
    );

    it.each([
        ['a bank', ONE(18), 'Payee A', 'Skip this occurrence'],
        ['a bank', ONE(18), 'Payee A', 'Post'],
        ['a loan', loanDetail(), 'Payee B', 'Skip this occurrence'],
        ['a loan', loanDetail(), 'Payee B', 'Post'],
    ] as const)(
        'draws the conflict of %s occurrence\'s %s press as a sheet over it, and Cancel gives back one history entry',
        async (_kind, detail, payee, act) => {
            serve(detail);
            stub.on('POST', SKIP, refused()).on('POST', FIRE_BANK, refused());
            const { onClose } = renderModal({ ...OCC, payee });
            const button = await post();
            await waitFor(() => expect(button).toBeEnabled());
            const trigger = screen.getByRole('button', { name: act });
            await userEvent.click(trigger);

            const conflict = await findConflictSheet(TITLE);
            const editor = screen.getByRole('dialog', { name: payee });
            expect(editor.compareDocumentPosition(conflict) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
            expect(depth()).toBe(2);

            const pops = await popsDuring(async () => {
                await userEvent.click(within(conflict).getByRole('button', { name: 'Cancel' }));
                await waitFor(() => expect(screen.queryByRole('dialog', { name: TITLE })).toBeNull());
            });

            expect(pops).toBe(1);
            expect(depth()).toBe(1);
            expect(screen.getByRole('dialog', { name: payee })).toBeInTheDocument();
            expect(onClose).not.toHaveBeenCalled();
        },
    );
});

// What Post and Skip send is the hook's, so the sheet's bodies are the dialog's whatever the
// figure: each case runs on both layouts and the two requests are held equal whole. Each
// position's amount at the currency's places (a 0-, 2- and 3-place currency).
const CASES: ReadonlyArray<[BoundaryPosition, ShapeCurrency, number]> = [
    [TYPICAL, 'JPY', 1800],
    [TYPICAL, 'USD', 1800],
    [TYPICAL, 'KWD', 1800],
    [LARGE_FRACTIONAL, 'JPY', 1000000],
    [LARGE_FRACTIONAL, 'USD', 999999.99],
    [LARGE_FRACTIONAL, 'KWD', 999999.991],
];
const NAMED = CASES.map(([p, c, a]) => [p.name, c, a] as const);

type Layout = 'desktop' | 'phone';

/** Mounts one layout's modal for `detail`, presses `act`, and returns the body it sent. */
async function sent(layout: Layout, detail: ReminderDetail, currency: string, act: 'Post' | 'Skip this occurrence') {
    window.localStorage.setItem('coffer.layout', layout);
    stub = stubFetch();
    serve(detail, currency);
    const { onClose } = renderModal({ ...OCC, payee: detail.payee, amount: -1800, currencyCode: currency });
    const button = await post();
    await waitFor(() => expect(button).toBeEnabled());
    const sheets = depth();
    fireEvent.click(screen.getByRole('button', { name: act }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    const route = act === 'Post' ? FIRE_BANK : SKIP;
    const calls = stub.callsTo('POST', route);
    expect(calls).toHaveLength(1);
    expect(stub.unrouted).toEqual([]);
    cleanup();
    return { body: calls[0]!.body as FireBankReminderRequest, sheets };
}

describe('Post or skip… on the phone layout: what a bank occurrence sends', () => {
    it.each(NAMED)('a %s single posting in %s is sent as the desktop sends it', async (_name, currency, amount) => {
        const desktop = await sent('desktop', ONE(amount), currency, 'Post');
        const phone = await sent('phone', ONE(amount), currency, 'Post');

        expect(desktop.sheets).toBe(0);
        expect(phone.sheets).toBe(1);
        expect(phone.body).toEqual(desktop.body);
        expect(phone.body).toMatchObject({
            version: 4, occurrenceDate: OCC.date, sourceAccountId: CHECKING, payee: 'Payee A',
            postings: [{ counterpartyAccountId: CATEGORY_A, amount: -amount }],
        });
    });

    it.each(NAMED)('a %s split of lines in %s is sent line for line as the desktop sends it', async (_name, currency, amount) => {
        // Two lines whose figures add inexactly in binary floating point at every place count.
        const lines = currency === 'JPY' ? [amount, 3] : currency === 'USD' ? [amount, 0.1, 0.2] : [amount, 0.001, 0.002];
        const desktop = await sent('desktop', SPLIT(lines), currency, 'Post');
        const phone = await sent('phone', SPLIT(lines), currency, 'Post');

        expect(phone.body).toEqual(desktop.body);
        expect(phone.body.postings.map((p) => p.amount)).toEqual(lines.map((a) => -a));
    });

    it('a 25-line split of inexact figures is sent as the desktop sends it', async () => {
        const lines = Array.from({ length: 25 }, () => 0.1);
        const desktop = await sent('desktop', SPLIT(lines), 'USD', 'Post');
        const phone = await sent('phone', SPLIT(lines), 'USD', 'Post');

        expect(phone.body).toEqual(desktop.body);
        expect(phone.body.postings).toHaveLength(25);
    });

    it.each(NAMED)('Skip of a %s occurrence in %s is sent as the desktop sends it', async (_name, currency, amount) => {
        const desktop = await sent('desktop', ONE(amount), currency, 'Skip this occurrence');
        const phone = await sent('phone', ONE(amount), currency, 'Skip this occurrence');

        expect(phone.body).toEqual(desktop.body);
        expect(phone.body).toEqual({ version: 4, occurrenceDate: OCC.date });
    });
});

describe('Post or skip… on the phone layout: what a managed loan payment sends', () => {
    // The legs' figures are placeholders the server recomputes; they are sent as the template holds
    // them, at the currency's places.
    const legsAt = (amount: number): readonly Line[] => [
        { counterparty: LOAN, counterpartyName: 'Loan A', amount: -amount },
        { counterparty: INTEREST, counterpartyName: 'Interest A', amount: -3 },
        { counterparty: ESCROW, counterpartyName: 'Escrow A', amount: -2 },
    ];

    it.each(NAMED)('Post of a %s payment in %s is sent as the desktop sends it', async (_name, currency, amount) => {
        const desktop = await sent('desktop', loanDetail(legsAt(amount)), currency, 'Post');
        const phone = await sent('phone', loanDetail(legsAt(amount)), currency, 'Post');

        expect(desktop.sheets).toBe(0);
        expect(phone.sheets).toBe(1);
        expect(phone.body).toEqual(desktop.body);
        expect(phone.body.postings.map((p) => p.counterpartyAccountId)).toEqual([LOAN, INTEREST, ESCROW]);
        expect(phone.body.postings[0]!.amount).toBe(-amount);
    });

    it.each(NAMED)('Skip of a %s payment in %s is sent as the desktop sends it', async (_name, currency, amount) => {
        const desktop = await sent('desktop', loanDetail(legsAt(amount)), currency, 'Skip this occurrence');
        const phone = await sent('phone', loanDetail(legsAt(amount)), currency, 'Skip this occurrence');

        expect(phone.body).toEqual(desktop.body);
    });
});
