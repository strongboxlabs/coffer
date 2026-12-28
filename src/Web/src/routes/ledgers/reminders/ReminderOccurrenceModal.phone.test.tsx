import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { findConflictCentred, findConflictSheet } from '@/components/conflict/conflictSheetFixtures';
import { popsDuring, pressBack } from '@/components/ui/sheetHistoryTestKit';
import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { LARGE_FRACTIONAL, TYPICAL, type BoundaryPosition, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { formatLedgerDate } from '@/lib/dates';
import { formatSignedAmount } from '@/lib/money';
import type { AccountSummary, ReminderDetail, UpcomingOccurrence } from '@/lib/types';
import type { FireInvestmentReminderRequest } from '@/lib/types/reminder';

import { ReminderOccurrenceModal } from './ReminderOccurrenceModal';

/**
 * Post or skip… on the phone layout: an investment occurrence opens the phone editor sheet
 * with the backlog note and a refused Post's line above the fields and Skip as the footer's
 * leading row; the states without an editor are sheets in its frame; a bank occurrence is a
 * sheet too (its own cases: ReminderOccurrenceModal.phoneBank.test.tsx). What Post sends is the
 * desktop's, over the boundary matrix. Mocked at `fetch`.
 * Every name and figure is synthetic.
 */

const LEDGER = 'ledger-1';
const CHECKING = 'acct-bank';
const BROKERAGE = 'acct-brokerage';
const HOLDINGS = 'acct-holdings';
const CATEGORY = 'cat-x';
const SECURITY = 'sec-1';

const accountsIn = (currency: string): AccountSummary[] => {
    const base = {
        ledgerId: LEDGER, parentId: null, categoryKind: null, currencyCode: currency,
        isActive: true, isSystem: false, feedConnectionId: null, needsReviewCount: 0,
        holdingsAccountId: null, isTradeCommission: false, version: 1,
    } satisfies Omit<AccountSummary, 'id' | 'name' | 'accountType'>;
    return [
        { ...base, id: CHECKING, name: 'Account A', accountType: 'bank' },
        { ...base, id: BROKERAGE, name: 'Account B', accountType: 'investment', holdingsAccountId: HOLDINGS },
        { ...base, id: CATEGORY, name: 'Category A', accountType: 'category', categoryKind: 'expense' },
    ];
};

const leg = (
    accountId: string, accountName: string, amount: number, postingRole: string | null = null,
    over: { securityId?: string; securityTicker?: string; quantity?: number; unitPrice?: number } = {},
) => ({
    legId: `tleg-${accountName}-${postingRole ?? 'none'}`, accountId, accountName, postingIndex: 0, amount,
    legMemo: null, legTags: [], securityId: null, securityTicker: null, quantity: null, unitPrice: null,
    postingRole, ...over,
});

const BANK: ReminderDetail = {
    id: 'r1', version: 4, kind: 'bank', payee: 'Payee A', memo: null, tags: [], checkNumber: null, action: null,
    rrule: 'FREQ=MONTHLY;BYMONTHDAY=1', startDate: '2026-01-01', endDate: null,
    nextDueDate: '2026-11-01', autoCommitDaysBefore: null, isActive: true,
    isLoanReminder: false, origin: 'manual', sourceAccountId: CHECKING,
    legs: [leg(CHECKING, 'Account A', -10), leg(CATEGORY, 'Category A', 10)],
};

/** A purchase of `quantity` shares at `price` for `amount`, the template an occurrence posts. */
const buy = (quantity: string, price: string, amount: number): ReminderDetail => ({
    ...BANK, kind: 'investment', action: 'buy', sourceAccountId: BROKERAGE,
    legs: [
        leg(HOLDINGS, 'Holdings', amount, 'security', {
            securityId: SECURITY, securityTicker: 'FNDA', quantity: Number(quantity), unitPrice: Number(price),
        }),
        leg(BROKERAGE, 'Account B', -amount, 'security'),
    ],
});

const OCC: UpcomingOccurrence = {
    date: '2026-11-01', kind: 'reminder', reminderId: 'r1', headerId: null,
    payee: 'Payee A', memo: null, amount: -1800, seriesNextDue: '2026-11-01',
};
/** An occurrence behind the series' next-due cursor: acting on it skips the earlier ones. */
const BEHIND: UpcomingOccurrence = { ...OCC, seriesNextDue: '2026-09-01' };

const SKIP = /\/reminders\/r1\/skip$/;
const FIRE_INVESTMENT = /\/reminders\/r1\/fire\/investment$/;

let stub: FetchStub;

function serve(detail: ReminderDetail, currency = 'USD') {
    stub
        .on('GET', /\/accounts$/, accountsIn(currency))
        .on('GET', /\/payees$/, [])
        .on('GET', /\/tags$/, [])
        .on('GET', /\/reminders\/r1$/, detail)
        .on('GET', /\/securities$/, [{
            id: SECURITY, ticker: 'FNDA', cusip: null, name: 'Fund A', assetClass: null, exchange: null,
            isActive: true, totalQuantity: 0, latestPrice: null, latestPriceAsOf: null, priceCurrencyCode: null,
            shareDecimals: 12,
        }])
        .on('GET', /\/holdings$/, {
            accountId: BROKERAGE, accountName: 'Account B', currencyCode: currency,
            summary: { portfolioValue: 0, costBasis: 0, unrealizedGain: 0, percentChange: 0, cashBalance: 0, total: 0 },
            positions: [],
        })
        .on('GET', /\/frequent-counterparties$/, { accounts: [], categories: [] })
        .on('GET', /\/similar-payees$/, [])
        .on('GET', /\/merge-candidates$/, [])
        .on('POST', SKIP, { occurrenceDate: '2026-11-01', nextDueDate: null, skippedEarlierCount: 0, skippedEarlierFrom: null })
        .on('POST', FIRE_INVESTMENT, { headerId: 'h-new', skippedEarlierCount: 0, skippedEarlierFrom: null });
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

/** How many sheets hold a history entry now: the phone's sheets do, the desktop's dialog does not. */
const depth = () => (window.history.state as { __cofferSheet?: number } | null)?.__cofferSheet ?? 0;
const writes = () => stub.calls.filter((c) => c.method !== 'GET');
const post = () => screen.findByRole('button', { name: 'Post' });

beforeEach(() => {
    stub = stubFetch();
    window.localStorage.setItem('coffer.layout', 'phone');
});
afterEach(() => {
    window.localStorage.removeItem('coffer.layout');
    vi.unstubAllGlobals();
});

describe('Post or skip… on the phone layout: an investment occurrence', () => {
    it('opens the phone editor sheet titled by the payee, with the date, amount and account under it', async () => {
        serve(buy('10', '180', 1800));
        renderModal();

        const button = await post();
        const dialog = screen.getByRole('dialog', { name: 'Payee A' });
        expect(depth()).toBe(1);
        expect(dialog).toHaveTextContent(
            `${formatLedgerDate(OCC.date)} · ${formatSignedAmount(-1800, 'USD')} · Account B`,
        );
        await waitFor(() => expect(button).toBeEnabled());
        expect(stub.unrouted).toEqual([]);
    });

    it('prints the backlog note first in the form, and none when nothing is behind', async () => {
        serve(buy('10', '180', 1800));
        renderModal(BEHIND);

        await post();
        const note = screen.getByText(/^Posting or skipping also marks earlier un-acted occurrences/);
        expect(note).toHaveTextContent('(back to ' + formatLedgerDate('2026-09-01') + ') as skipped.');
        expect(note.parentElement!.firstElementChild).toBe(note);
        // The phone's sheet: its own history entry, with the note inside the sheet's scrolling body.
        expect(depth()).toBe(1);
        expect(screen.getByRole('dialog', { name: 'Payee A' })).toContainElement(
            note.closest('.overflow-y-auto') as HTMLElement,
        );

        cleanup();
        renderModal(OCC);
        await post();
        expect(screen.queryByText(/earlier un-acted occurrences/)).toBeNull();
    });

    it('has Skip as a full-width row above Cancel and Post, and Skip skips', async () => {
        serve(buy('10', '180', 1800));
        const { onClose, onActed } = renderModal();
        await post();

        const skip = screen.getByRole('button', { name: 'Skip this occurrence' });
        expect(skip).toHaveClass('w-full');
        const footer = skip.closest('.border-t')!;
        expect(within(footer as HTMLElement).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
        await userEvent.click(skip);

        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        const skips = stub.callsTo('POST', SKIP);
        expect(skips).toHaveLength(1);
        expect(skips[0]!.body).toEqual({ version: 4, occurrenceDate: OCC.date });
        expect(onActed).toHaveBeenCalledWith(null);
        expect(stub.callsTo('POST', FIRE_INVESTMENT)).toEqual([]);
        expect(stub.unrouted).toEqual([]);
    });

    it('a refused Post prints the host\'s line above the fields and scrolls the form back to its top', async () => {
        serve(buy('10', '180', 1800));
        stub.on('POST', FIRE_INVESTMENT, problem(503, 'Saving is paused. Try again in a moment.'));
        renderModal();
        const button = await post();
        await waitFor(() => expect(button).toBeEnabled());
        const body = screen.getByText('Payee').closest('.overflow-y-auto') as HTMLElement;
        body.scrollTop = 240;

        fireEvent.click(button);

        const line = await screen.findByRole('alert');
        expect(line).toHaveTextContent('Saving is paused. Try again in a moment.');
        expect(line.parentElement!.firstElementChild).toBe(line);
        await waitFor(() => expect(body.scrollTop).toBe(0));
        expect(depth()).toBe(1);
    });

    it('closes on Back with no question and sends nothing', async () => {
        serve(buy('10', '180', 1800));
        const { onClose } = renderModal();
        await post();

        await pressBack();

        expect(onClose).toHaveBeenCalledTimes(1);
        expect(writes()).toEqual([]);
    });
});

describe('Post or skip… on the phone layout: the states without an editor', () => {
    it('says Loading… with Close alone while the series is read', async () => {
        serve(buy('10', '180', 1800));
        const answered = globalThis.fetch;
        vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
            new URL(String(input), 'http://localhost').pathname.endsWith('/reminders/r1')
                ? new Promise<Response>(() => {})
                : answered(input, init));
        const { onClose } = renderModal();

        const dialog = await screen.findByRole('dialog', { name: 'Payee A' });
        expect(within(dialog).getByText('Loading…')).toBeInTheDocument();
        expect(depth()).toBe(1);
        expect(within(dialog).queryByRole('button', { name: 'Skip this occurrence' })).toBeNull();
        await userEvent.click(within(dialog).getAllByRole('button', { name: 'Close' })[1]!);
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('a failed read says it could not load the reminder, with Close and no retry', async () => {
        serve(buy('10', '180', 1800));
        stub.on('GET', /\/reminders\/r1$/, problem(500, 'The reminder could not be read.'));
        renderModal();

        const dialog = await screen.findByRole('dialog', { name: 'Payee A' });
        expect(await within(dialog).findByRole('alert')).toHaveTextContent('Could not load this reminder.');
        expect(depth()).toBe(1);
        expect(within(dialog).queryByRole('button', { name: 'Retry' })).toBeNull();
        const close = within(dialog).getAllByRole('button', { name: 'Close' });
        expect(close).toHaveLength(2);
        expect(close[1]).toHaveClass('flex-1');
    });

    it('a series with no recognised action says it cannot be edited', async () => {
        serve({ ...buy('10', '180', 1800), action: null });
        renderModal();

        const dialog = await screen.findByRole('dialog', { name: 'Payee A' });
        expect(await within(dialog).findByRole('alert')).toHaveTextContent(
            'This reminder can\'t be edited (no source account / unsupported shape).',
        );
        expect(depth()).toBe(1);
        expect(within(dialog).getAllByRole('button', { name: 'Close' })[1]).toHaveClass('flex-1');
    });
});

describe('Post or skip… on the phone layout: a bank occurrence', () => {
    // ADR-0134 F4: the sheet that waited for the series used to give way to the centred dialog once the
    // series said it was a bank one. The bank sheet takes its place in the same frame.
    it('opens a sheet, never the centred dialog', async () => {
        serve(BANK);
        renderModal();

        // Settled: the bank sheet's own fields are on screen, so the load has finished.
        expect(await screen.findByLabelText('Payee')).toBeInTheDocument();
        await post();
        // One sheet, in the history, drawn in the frame the waiting sheet had.
        const dialog = screen.getByRole('dialog', { name: 'Payee A' });
        expect(screen.getAllByRole('dialog')).toEqual([dialog]);
        expect(depth()).toBe(1);
        // The centred dialog's name is the payee, an em dash and the date.
        expect(screen.queryByRole('dialog', { name: `Payee A — ${formatLedgerDate(OCC.date)}` })).toBeNull();
        // A full-height frame with no grab bar, Skip as a full-width row in the footer.
        expect(dialog.querySelector('.h-fixed-6px.w-fixed-40px')).toBeNull();
        expect(screen.getByRole('button', { name: 'Skip this occurrence' })).toHaveClass('w-full');
        expect(stub.unrouted).toEqual([]);
    });
});

// What a Post sends is the hook's, so the sheet's body is the dialog's whatever the figure:
// each case runs on both layouts, and the two requests are held equal whole. Each position's
// amount at the currency's places (a 0-, 2- and 3-place currency).
const CASES: ReadonlyArray<[BoundaryPosition, ShapeCurrency, number]> = [
    [TYPICAL, 'JPY', 1800],
    [TYPICAL, 'USD', 1800],
    [TYPICAL, 'KWD', 1800],
    [LARGE_FRACTIONAL, 'JPY', 1000000],
    [LARGE_FRACTIONAL, 'USD', 999999.99],
    [LARGE_FRACTIONAL, 'KWD', 999999.991],
];

describe('Post or skip… on the phone layout: what Post sends', () => {
    async function posted(layout: 'desktop' | 'phone', position: BoundaryPosition, currency: ShapeCurrency, amount: number) {
        window.localStorage.setItem('coffer.layout', layout);
        stub = stubFetch();
        serve(buy(position.quantity, position.buyPrice, amount), currency);
        const { onClose } = renderModal({ ...OCC, amount: -amount, currencyCode: currency });
        const button = await post();
        await waitFor(() => expect(button).toBeEnabled());
        const sheets = depth();
        fireEvent.click(button);
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        const sent = stub.callsTo('POST', FIRE_INVESTMENT);
        expect(sent).toHaveLength(1);
        expect(stub.unrouted).toEqual([]);
        cleanup();
        return { body: sent[0]!.body as FireInvestmentReminderRequest, sheets };
    }

    it.each(CASES.map(([p, c, a]) => [p.name, c, p, a] as const))(
        'a %s purchase in %s is sent as the desktop sends it',
        async (_name, currency, position, amount) => {
            const desktop = await posted('desktop', position, currency, amount);
            const phone = await posted('phone', position, currency, amount);

            expect(desktop.sheets).toBe(0);
            expect(phone.sheets).toBe(1);
            expect(phone.body).toEqual(desktop.body);
            expect(phone.body.transaction).toMatchObject({
                action: 'buy', securityId: SECURITY, shares: Number(position.quantity),
                price: Number(position.buyPrice), amount,
            });
        },
    );
});

describe('Post or skip… on the phone layout: the header line', () => {
    async function headerLine(layout: 'desktop' | 'phone', currency: ShapeCurrency, amount: number, position: BoundaryPosition) {
        window.localStorage.setItem('coffer.layout', layout);
        stub = stubFetch();
        serve(buy(position.quantity, position.buyPrice, amount), currency);
        renderModal({ ...OCC, amount: -amount, currencyCode: currency });
        const button = await post();
        await waitFor(() => expect(button).toBeEnabled());
        const date = formatLedgerDate(OCC.date);
        const figure = formatSignedAmount(-amount, currency);
        const words = `${date} · ${figure} · Account B`;
        const line = Array.from(document.querySelectorAll('*')).filter((el) => el.textContent === words).at(-1);
        expect(line, words).toBeDefined();
        return { date, figure, line: line! };
    }

    it.each(CASES.map(([p, c, a]) => [p.name, c, p, a] as const))(
        'a %s purchase in %s prints its date, amount and account in the one face the desktop dialog does',
        async (_name, currency, position, amount) => {
            const { line } = await headerLine('phone', currency, amount, position);

            expect(line.querySelector('.font-mono')).toBeNull();
            expect(line.className).not.toContain('font-mono');
        },
    );

    it('is set in one face on the desktop dialog, as it was', async () => {
        const { line } = await headerLine('desktop', 'USD', 1800, TYPICAL);

        expect(line.querySelector('.font-mono')).toBeNull();
    });

    it('draws Skip in the ghost button\'s own weight and colour, as the desktop dialog does, full width only', async () => {
        const skipOf = async (layout: 'desktop' | 'phone') => {
            window.localStorage.setItem('coffer.layout', layout);
            stub = stubFetch();
            serve(buy(TYPICAL.quantity, TYPICAL.buyPrice, 1800), 'USD');
            renderModal({ ...OCC, amount: -1800, currencyCode: 'USD' });
            const button = await post();
            await waitFor(() => expect(button).toBeEnabled());
            const skip = screen.getByRole('button', { name: 'Skip this occurrence' });
            const faces = ['font-medium', 'font-semibold', 'text-text', 'text-text-muted'].filter((c) => skip.classList.contains(c));
            cleanup();
            return faces;
        };

        const desktop = await skipOf('desktop');
        const phone = await skipOf('phone');

        expect(desktop).toEqual(['font-medium', 'text-text']);
        expect(phone).toEqual(desktop);
    });
});

// A write refused because the series moved asks in the layout's own frame: the phone's sheet, as
// the phone register asks (design frame 30), over the editor sheet whose Post or Skip it answers;
// the desktop's centred dialog on the desktop.
describe('Post or skip… on the phone layout: a version conflict', () => {
    const CONFLICT_TITLE = 'This reminder changed while you were editing.';
    const refused = () => problem(
        409, 'This reminder was changed by someone else.', 'reminders-version-conflict',
        { entity: 'reminders', entityId: 'r1', currentVersion: 9, current: { ...buy('10', '180', 1800), version: 9 } },
    );

    /** Skips or posts the occurrence while the series has moved to version 9. */
    async function refuse(
        layout: 'desktop' | 'phone',
        act: 'Skip this occurrence' | 'Post',
        tap: 'click' | 'focusing tap' = 'click',
    ) {
        window.localStorage.setItem('coffer.layout', layout);
        serve(buy('10', '180', 1800));
        stub.on('POST', SKIP, refused()).on('POST', FIRE_INVESTMENT, refused());
        const { onClose, onActed } = renderModal();
        const button = await post();
        await waitFor(() => expect(button).toBeEnabled());
        const trigger = screen.getByRole('button', { name: act });
        // A tap puts focus on the button it presses; a bare click event does not.
        if (tap === 'click') fireEvent.click(trigger);
        else await userEvent.click(trigger);
        return { onClose, onActed, trigger };
    }

    it.each(['Skip this occurrence', 'Post'] as const)(
        'draws the conflict of %s as the phone sheet, over the editor sheet, with focus on its heading and its choices in one row',
        async (act) => {
            await refuse('phone', act);

            const conflict = await findConflictSheet(CONFLICT_TITLE);

            const editor = screen.getByRole('dialog', { name: 'Payee A' });
            // Overlays share one z-index, so the later one in the document is the one drawn on top.
            expect(editor.compareDocumentPosition(conflict) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
            expect(depth()).toBe(2);
        },
    );

    it('closes the conflict alone on Back, leaving the editor sheet open', async () => {
        const { onClose, onActed } = await refuse('phone', 'Skip this occurrence');
        await findConflictSheet(CONFLICT_TITLE);

        await pressBack();

        await waitFor(() => expect(screen.queryByRole('dialog', { name: CONFLICT_TITLE })).toBeNull());
        expect(screen.getByRole('dialog', { name: 'Payee A' })).toBeInTheDocument();
        expect(depth()).toBe(1);
        expect(onClose).not.toHaveBeenCalled();
        expect(onActed).not.toHaveBeenCalled();
        expect(stub.callsTo('POST', SKIP)).toHaveLength(1);
    });

    it.each([
        ['Skip this occurrence', 'Cancel'],
        ['Skip this occurrence', 'Use current'],
        ['Post', 'Cancel'],
        ['Post', 'Use current'],
    ] as const)(
        'gives back exactly one history entry when %s is answered with %s, and focus returns to the button',
        async (act, choice) => {
            const { onClose, trigger } = await refuse('phone', act, 'focusing tap');
            const conflict = await findConflictSheet(CONFLICT_TITLE);
            expect(depth()).toBe(2);

            const pops = await popsDuring(async () => {
                await userEvent.click(within(conflict).getByRole('button', { name: choice }));
                await waitFor(() => expect(screen.queryByRole('dialog', { name: CONFLICT_TITLE })).toBeNull());
            });

            expect(pops).toBe(1);
            expect(depth()).toBe(1);
            expect(screen.getByRole('dialog', { name: 'Payee A' })).toBeInTheDocument();
            // Cancel leaves the editor sheet as it was; Use current asks the host to close it, as the
            // desktop's dialog does (the host here is a stub that keeps the sheet drawn).
            expect(onClose).toHaveBeenCalledTimes(choice === 'Use current' ? 1 : 0);
            expect(trigger).toHaveFocus();
        },
    );

    it('keeps the centred dialog on the desktop layout', async () => {
        await refuse('desktop', 'Skip this occurrence');

        await findConflictCentred(CONFLICT_TITLE);

        expect(depth()).toBe(0);
    });
});
