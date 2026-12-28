import { describe, expect, it } from 'vitest';

import { NO_NOTES } from '@/lib/annotations/rowNotesFixture';
import { POSITIONS, SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { formatLedgerDate } from '@/lib/dates';
import type { DisplayRow, RegisterEntryOf } from '@/lib/splitCollapse';
import type { InvestmentRow, RegisterEntry, SelectionRequest, SelectionSummary } from '@/lib/types';

import {
    PAGE_SIZE,
    displayRowId,
    displayRowPostedAt,
    filterResultCount,
    investmentDisplayRows,
    isLedgerInvestmentAction,
    isStatusStatic,
    narrowToInvestmentEntries,
    oldestPostedAtLabelOf,
    orderedHeaderIds,
    registerIsEmpty,
    selectedCountOf,
    selectedSumOf,
    selectionIncludesReadOnlyRow,
    visibleInvestmentEntries,
    visibleRowsForSelection,
} from './registerModel';

/**
 * The investment register's row model, apart from the page that draws it. The selection's
 * Σ is money, so it runs over the boundary matrix (engineering standards 5.2.1): each
 * position's cost, as a double that does not add exactly, in every currency of the money
 * dimension. Every name and figure is synthetic.
 */

const TODAY = new Date(2026, 4, 15, 12, 0, 0);

function row(over: Partial<InvestmentRow> = {}): InvestmentRow {
    return {
        ...NO_NOTES,
        kind: 'investment', version: 1, id: 'leg-1', accountId: 'brokerage', payee: null, amount: 0,
        postedAt: '2026-05-10T00:00:00Z', transactedAt: null, status: 'uncleared', isHidden: false,
        balanceAfter: 0, origin: 'manual', isPending: false, investmentAction: 'buy', externalId: null,
        currencyCode: 'USD', balanceCurrencyCode: 'USD',
        checkNumber: null, counterpartyId: 'cp', txnGroupId: null, legIndex: 0, counterpartyAccountId: null,
        counterpartyAccountName: null, counterpartyAccountType: null, headerId: 'h-1', clearedAt: null,
        clearedByUserId: null, createdAt: '2026-05-10T00:00:00Z', onlineMatchFitid: null, onlineMatchFiId: null,
        needsReview: false, securityId: 'sec', securityTicker: 'IDX', securityName: 'Index Fund', quantity: 1,
        unitPrice: 1, postingRole: 'security', ingestActionHint: null, ingestSecurityId: null,
        ingestShares: null, ingestUnitPrice: null, ingestFee: null, ingestAmount: null,
        ingestSecurityTickerHint: null, categoryAccountId: null, categoryAccountName: null,
        categoryAccountType: null, transferAccountId: null, transferAccountName: null,
        transferAccountType: null, feeAmount: null, feeCategoryId: null, feeCategoryName: null,
        providerRawPayload: null, headerAccountNetAmount: null, providerKey: null, isMergeWinner: false,
        importSource: null, derivedAction: null, accountPostingsOnHeader: 1, headerTotalPostings: 2,
        ...over,
    };
}

const entry = (txn: InvestmentRow): RegisterEntryOf<InvestmentRow> =>
    ({ kind: 'txn', txn, groupId: null, legs: null });

const txnRow = (txn: InvestmentRow): DisplayRow<InvestmentRow> => ({ kind: 'txn', txn });

describe('row identity', () => {
    it('identifies an editable row by its header and a read-only row by its own leg', () => {
        expect(displayRowId(txnRow(row({ id: 'leg-9', headerId: 'h-9' })))).toBe('h-9');
        expect(displayRowId(txnRow(row({ id: 'leg-9', headerId: 'h-9', isReadOnly: true })))).toBe('leg-9');
    });

    it('identifies a split parent by its group and a split leg by its id', () => {
        const parent: DisplayRow<InvestmentRow> = { kind: 'split-parent', groupId: 'g-1', legs: [row()], expanded: false };
        const leg: DisplayRow<InvestmentRow> = { kind: 'split-leg', leg: row({ id: 'leg-3' }) };

        expect(displayRowId(parent)).toBe('g:g-1');
        expect(displayRowId(leg)).toBe('leg-3');
    });

    it('dates a row by its leg, and a row with none by nothing', () => {
        const at = '2026-04-01T00:00:00Z';

        expect(displayRowPostedAt(txnRow(row({ postedAt: at })))).toBe(at);
        expect(displayRowPostedAt({ kind: 'split-leg', leg: row({ postedAt: at }) })).toBe(at);
        expect(displayRowPostedAt({ kind: 'split-parent', groupId: 'g', legs: [row({ postedAt: at })], expanded: false })).toBe(at);
        expect(displayRowPostedAt({ kind: 'split-parent', groupId: 'g', legs: [], expanded: false })).toBeUndefined();
    });

    it('asks the server for pages of a hundred', () => {
        expect(PAGE_SIZE).toBe(100);
    });
});

describe('isLedgerInvestmentAction', () => {
    it('accepts the editor\'s actions and nothing else', () => {
        expect(isLedgerInvestmentAction('buy')).toBe(true);
        expect(isLedgerInvestmentAction('transfer_shares')).toBe(true);
        expect(isLedgerInvestmentAction('Xfr')).toBe(false);
        expect(isLedgerInvestmentAction('')).toBe(false);
        expect(isLedgerInvestmentAction(null)).toBe(false);
    });
});

describe('narrowToInvestmentEntries', () => {
    it('keeps an investment row as a flat entry', () => {
        const txn = row();

        expect(narrowToInvestmentEntries([{ kind: 'txn', txn, groupId: null, legs: null } as RegisterEntry]))
            .toEqual([entry(txn)]);
    });

    it('shows a group\'s rows one per row, and drops a row that is not an investment row', () => {
        const a = row({ id: 'leg-a' });
        const b = row({ id: 'leg-b' });
        const bank = { ...row({ id: 'leg-bank' }), kind: 'bank' } as unknown as InvestmentRow;

        const narrowed = narrowToInvestmentEntries([
            { kind: 'group', txn: null, groupId: 'g-1', legs: [a, bank, b] } as unknown as RegisterEntry,
            { kind: 'txn', txn: bank, groupId: null, legs: null } as unknown as RegisterEntry,
        ]);

        expect(narrowed).toEqual([entry(a), entry(b)]);
    });

    it('is empty for an empty window', () => {
        expect(narrowToInvestmentEntries([])).toEqual([]);
    });
});

describe('the status view', () => {
    const cleared = row({ id: 'c', headerId: 'h-c', status: 'cleared' });
    const uncleared = row({ id: 'u', headerId: 'h-u', status: 'uncleared' });
    const scheduled = row({ id: 's', headerId: 'h-s', postedAt: '2026-06-01T00:00:00Z' });
    const review = row({ id: 'r', headerId: 'h-r', needsReview: true });
    const hidden = row({ id: 'x', headerId: 'h-x', isHidden: true });
    const all = [cleared, uncleared, scheduled, review, hidden].map(entry);
    const ids = (view: Parameters<typeof visibleInvestmentEntries>[1]) =>
        visibleInvestmentEntries(all, view, TODAY).map((e) => (e.kind === 'txn' ? e.txn.id : ''));

    it('shows every entry under All', () => {
        expect(ids('all')).toEqual(['c', 'u', 's', 'r', 'x']);
    });

    it('narrows to the entries that pass the view', () => {
        expect(ids('cleared')).toEqual(['c']);
        expect(ids('uncleared')).toEqual(['u', 'r', 'x']);
        expect(ids('scheduled')).toEqual(['s']);
        expect(ids('needs_review')).toEqual(['r']);
        expect(ids('hidden')).toEqual(['x']);
    });

    it('turns the visible entries into one txn display row each, in order', () => {
        const rows = investmentDisplayRows(visibleInvestmentEntries(all, 'cleared', TODAY));

        expect(rows).toEqual([txnRow(cleared)]);
    });

    it('counts a register as empty before the view narrows it, not after', () => {
        expect(registerIsEmpty([])).toBe(true);
        expect(registerIsEmpty(all)).toBe(false);
        // A view that hides every loaded entry leaves the list blank; the register is not empty.
        expect(visibleInvestmentEntries([entry(cleared)], 'hidden', TODAY)).toEqual([]);
        expect(registerIsEmpty([entry(cleared)])).toBe(false);
    });

    it('freezes a row\'s status glyph when it is scheduled, pending, or the reader is a viewer', () => {
        expect(isStatusStatic(uncleared, TODAY, true)).toBe(false);
        expect(isStatusStatic(scheduled, TODAY, true)).toBe(true);
        expect(isStatusStatic(row({ isPending: true }), TODAY, true)).toBe(true);
        expect(isStatusStatic(uncleared, TODAY, false)).toBe(true);
    });
});

describe('the filter\'s match count and the end sentinel', () => {
    const BUCKETS = [{ count: 3 }, { count: 4 }, { count: 0 }];

    it('is the buckets\' total when a filter is active, and nothing when none is', () => {
        expect(filterResultCount({ search: 'q' }, BUCKETS)).toBe(7);
        expect(filterResultCount({ tags: ['x'] }, [])).toBe(0);
        expect(filterResultCount({}, BUCKETS)).toBeNull();
        expect(filterResultCount({ includeSubcategories: true }, BUCKETS)).toBeNull();
    });

    it('labels the oldest sentinel with the last entry\'s posted date', () => {
        const newest = entry(row({ postedAt: '2026-05-10T00:00:00Z' }));
        const oldest = entry(row({ postedAt: '2025-01-03T00:00:00Z' }));

        expect(oldestPostedAtLabelOf([newest, oldest])).toBe(formatLedgerDate('2025-01-03T00:00:00Z'));
        expect(oldestPostedAtLabelOf([])).toBeNull();
    });
});

describe('selection', () => {
    const a = row({ id: 'leg-a', headerId: 'h-a', createdAt: '2026-05-01T00:00:00Z' });
    const b = row({ id: 'leg-b', headerId: 'h-b', createdAt: '2026-05-02T00:00:00Z', isReadOnly: true });
    const sharedLeg = (headerId: string): DisplayRow<InvestmentRow> => ({ kind: 'split-leg', leg: row({ headerId }) });
    const ROWS: DisplayRow<InvestmentRow>[] = [
        txnRow(a),
        txnRow(row({ id: 'leg-a2', headerId: 'h-a' })),
        { kind: 'split-parent', groupId: 'g-1', legs: [row({ headerId: 'h-g', createdAt: '2026-05-03T00:00:00Z' })], expanded: true },
        sharedLeg('h-g'),
        txnRow(b),
    ];

    it('orders the selectable header ids by display order, once each for neighbours', () => {
        expect(orderedHeaderIds(ROWS)).toEqual(['h-a', 'h-g', 'h-b']);
    });

    it('lists each selectable header once, with its createdAt, split lines counted with their parent', () => {
        expect(visibleRowsForSelection(ROWS)).toEqual([
            { headerId: 'h-a', createdAt: '2026-05-01T00:00:00Z' },
            { headerId: 'h-g', createdAt: '2026-05-03T00:00:00Z' },
            { headerId: 'h-b', createdAt: '2026-05-02T00:00:00Z' },
        ]);
    });

    const explicit = (...headerIds: string[]): SelectionRequest => ({ kind: 'explicit', accountId: 'brokerage', headerIds });
    const all: SelectionRequest = {
        kind: 'all', accountId: 'brokerage', statusFilter: 'all', selectedAt: '2026-05-15T00:00:00Z', excludeIds: [],
    };

    it('finds a read-only row in an explicit selection only', () => {
        expect(selectionIncludesReadOnlyRow(explicit('h-a', 'h-b'), ROWS)).toBe(true);
        expect(selectionIncludesReadOnlyRow(explicit('h-a'), ROWS)).toBe(false);
        expect(selectionIncludesReadOnlyRow(explicit('h-unloaded'), ROWS)).toBe(false);
        // The server restricts a select-all to rows this register can edit.
        expect(selectionIncludesReadOnlyRow(all, ROWS)).toBe(false);
    });

    const summary = (over: Partial<SelectionSummary>): SelectionSummary => ({
        count: 2, totalCount: 3, readOnlyCount: 1, sumOnAccount: 0, currencyCode: 'USD', ...over,
    });

    it('counts the rows a change acts on from the summary, else from the explicit ids', () => {
        expect(selectedCountOf(explicit('h-a', 'h-b', 'h-c'), summary({ count: 2 }))).toBe(2);
        expect(selectedCountOf(explicit('h-a', 'h-b', 'h-c'), null)).toBe(3);
        expect(selectedCountOf(all, null)).toBe(0);
        expect(selectedCountOf(all, summary({ count: 0 }))).toBe(0);
    });

    const MATRIX = POSITIONS.flatMap((p) =>
        (Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[]).map((c) => [`${p.name} in ${c}`, p, c] as const));

    it.each(MATRIX)('passes the Σ through untouched, in the currency the summary names: %s', (_, p, currency) => {
        // A product of doubles that is not its decimal value: it must reach the footer as it is.
        const sum = Number(p.quantity) * Number(p.buyPrice);

        expect(selectedSumOf(summary({ sumOnAccount: sum, currencyCode: currency }), 'USD'))
            .toEqual({ sum, currency });
        expect(selectedSumOf(summary({ sumOnAccount: -sum, currencyCode: currency }), currency))
            .toEqual({ sum: -sum, currency });
    });

    it('keeps a Σ that is null for want of a rate null, and reads no summary as a zero', () => {
        expect(selectedSumOf(summary({ sumOnAccount: null }), 'USD')).toEqual({ sum: null, currency: 'USD' });
        expect(selectedSumOf(null, 'JPY')).toEqual({ sum: 0, currency: 'JPY' });
    });

    it('has no currency while the account\'s is not known', () => {
        expect(selectedSumOf(summary({ currencyCode: 'KWD' }), null).currency).toBeNull();
        expect(selectedSumOf(null, null)).toEqual({ sum: 0, currency: null });
    });
});
