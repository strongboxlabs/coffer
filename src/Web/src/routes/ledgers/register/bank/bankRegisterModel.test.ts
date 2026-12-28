import { describe, expect, it } from 'vitest';

import { POSITIONS, SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { formatLedgerDate } from '@/lib/dates';
import type { DisplayRow } from '@/lib/splitCollapse';
import type { AccountSummary, BankRow, SelectionRequest, SelectionSummary } from '@/lib/types';

import { BANK_BULK_REFUSALS, bankBulkDeleteTitle } from '../shell/bulkRefusals';
import { CHECKING_A, bankRow, groupEntry, txnEntry } from './bankRegisterFixtures';
import {
    PAGE_SIZE,
    bankDisplayRows,
    categoryTrailOf,
    displayRowId,
    displayRowPostedAt,
    entryStatusRow,
    filterResultCount,
    isStatusStatic,
    moveRefusal,
    narrowToBankEntries,
    oldestPostedAtLabelOf,
    openedVersionOf,
    orderedHeaderIds,
    registerIsEmpty,
    savedRowFocusId,
    selectedCountOf,
    selectedSumOf,
    selectionIncludesReadOnlyRow,
    splitParentRow,
    visibleBankEntries,
    visibleRowsForSelection,
} from './bankRegisterModel';

/**
 * The bank register's row model, apart from the page that draws it. The selection's Σ and
 * a split parent's net are money, so they run over the boundary matrix (engineering
 * standards 5.2.1): each position's cost, as a double that does not add exactly, in every
 * currency of the money dimension, and a split whose lines are doubles that do not sum to
 * their decimal total. Every name and figure is synthetic.
 */

const TODAY = new Date(2026, 4, 15, 12, 0, 0);
const CURRENCIES = Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[];
const MATRIX = POSITIONS.flatMap((p) => CURRENCIES.map((c) => [`${p.name} in ${c}`, p, c] as const));

const flat = (txn: BankRow): DisplayRow<BankRow> => ({ kind: 'txn', txn });
const parent = (groupId: string, legs: BankRow[], expanded = false): DisplayRow<BankRow> =>
    ({ kind: 'split-parent', groupId, legs, expanded });
const line = (leg: BankRow): DisplayRow<BankRow> => ({ kind: 'split-leg', leg });

describe('row identity', () => {
    it('identifies a row by its leg, a split parent by its group, a split line by its own leg', () => {
        expect(displayRowId(flat(bankRow({ id: 'leg-9', headerId: 'h-9' })))).toBe('leg-9');
        expect(displayRowId(parent('g-1', [bankRow()]))).toBe('g:g-1');
        expect(displayRowId(line(bankRow({ id: 'leg-3' })))).toBe('leg-3');
    });

    it('moves the cursor onto a saved header\'s first row: a single that became a split is its group now', () => {
        expect(savedRowFocusId({ kind: 'txn', txn: bankRow({ id: 'leg-7' }), groupId: null, legs: null }))
            .toBe('leg-7');
        expect(savedRowFocusId({ kind: 'group', txn: null, groupId: 'g-2', legs: [bankRow()] })).toBe('g:g-2');
    });

    it('dates a row by its leg, and a row with none by nothing', () => {
        const at = '2026-04-01T00:00:00Z';

        expect(displayRowPostedAt(flat(bankRow({ postedAt: at })))).toBe(at);
        expect(displayRowPostedAt(line(bankRow({ postedAt: at })))).toBe(at);
        expect(displayRowPostedAt(parent('g', [bankRow({ postedAt: at })]))).toBe(at);
        expect(displayRowPostedAt(parent('g', []))).toBeUndefined();
    });

    it('asks the server for pages of a hundred', () => {
        expect(PAGE_SIZE).toBe(100);
    });

    it('names the version an editor opens on: the first row the header has, a split\'s canonical leg', () => {
        const rows = [
            flat(bankRow({ headerId: 'h-a', version: 4 })),
            parent('g-1', [bankRow({ headerId: 'h-g', version: 7 }), bankRow({ headerId: 'h-g', version: 7 })]),
            line(bankRow({ headerId: 'h-l', version: 9 })),
        ];

        expect(openedVersionOf(rows, 'h-a')).toBe(4);
        expect(openedVersionOf(rows, 'h-g')).toBe(7);
        expect(openedVersionOf(rows, 'h-l')).toBe(9);
        expect(openedVersionOf(rows, 'h-missing')).toBeNull();
    });
});

describe('narrowToBankEntries', () => {
    it('keeps a bank row as a flat entry and a group as a group', () => {
        const a = bankRow({ id: 'a' });
        const b = bankRow({ id: 'b', headerId: 'h-b' });
        const c = bankRow({ id: 'c', headerId: 'h-b', legIndex: 1 });

        expect(narrowToBankEntries([txnEntry(a), groupEntry('g-1', [b, c])])).toEqual([
            { kind: 'txn', txn: a, groupId: null, legs: null },
            { kind: 'group', txn: null, groupId: 'g-1', legs: [b, c] },
        ]);
    });

    it('drops a row that is not a bank row, and a group left with no bank line', () => {
        const a = bankRow({ id: 'a' });
        const foreign = { ...bankRow({ id: 'x' }), kind: 'investment' } as unknown as BankRow;

        expect(narrowToBankEntries([
            txnEntry(foreign),
            groupEntry('g-1', [foreign]),
            groupEntry('g-2', [foreign, a]),
        ])).toEqual([{ kind: 'group', txn: null, groupId: 'g-2', legs: [a] }]);
    });

    it('is empty for an empty window', () => {
        expect(narrowToBankEntries([])).toEqual([]);
    });
});

describe('the status view and the display rows', () => {
    const cleared = bankRow({ id: 'c', headerId: 'h-c', status: 'cleared' });
    const uncleared = bankRow({ id: 'u', headerId: 'h-u' });
    const scheduled = bankRow({ id: 's', headerId: 'h-s', postedAt: '2026-06-01T00:00:00Z' });
    const review = bankRow({ id: 'r', headerId: 'h-r', needsReview: true });
    const hidden = bankRow({ id: 'x', headerId: 'h-x', isHidden: true });
    const lineA = bankRow({ id: 'la', headerId: 'h-g', legIndex: 0, status: 'cleared' });
    const lineB = bankRow({ id: 'lb', headerId: 'h-g', legIndex: 1, status: 'cleared' });
    const all = narrowToBankEntries([
        txnEntry(cleared), txnEntry(uncleared), txnEntry(scheduled), txnEntry(review), txnEntry(hidden),
        groupEntry('g-1', [lineA, lineB]),
    ]);
    const ids = (view: Parameters<typeof visibleBankEntries>[1]) =>
        visibleBankEntries(all, view, TODAY).map((e) => (e.kind === 'txn' ? e.txn.id : `g:${e.groupId}`));

    it('shows every entry under All, and narrows to those that pass the view', () => {
        expect(ids('all')).toEqual(['c', 'u', 's', 'r', 'x', 'g:g-1']);
        expect(ids('cleared')).toEqual(['c', 'g:g-1']);
        expect(ids('scheduled')).toEqual(['s']);
        expect(ids('needs_review')).toEqual(['r']);
        expect(ids('hidden')).toEqual(['x']);
    });

    it('reads a group\'s status off its canonical leg', () => {
        expect(entryStatusRow(all.at(-1)!)).toBe(lineA);
    });

    it('lists a split as one parent row, and its lines after it only while it is expanded', () => {
        const entries = visibleBankEntries(all, 'cleared', TODAY);

        expect(bankDisplayRows(entries, new Set()).map(displayRowId)).toEqual(['c', 'g:g-1']);
        expect(bankDisplayRows(entries, new Set(['g-1'])).map(displayRowId)).toEqual(['c', 'g:g-1', 'la', 'lb']);
    });

    it('counts a register as empty before the view narrows it, not after', () => {
        expect(registerIsEmpty([])).toBe(true);
        expect(registerIsEmpty(all)).toBe(false);
        expect(visibleBankEntries(narrowToBankEntries([txnEntry(cleared)]), 'hidden', TODAY)).toEqual([]);
        expect(registerIsEmpty(narrowToBankEntries([txnEntry(cleared)]))).toBe(false);
    });

    it('freezes a row\'s status glyph when it is scheduled, pending, or the reader is a viewer', () => {
        expect(isStatusStatic(uncleared, TODAY, true)).toBe(false);
        expect(isStatusStatic(scheduled, TODAY, true)).toBe(true);
        expect(isStatusStatic(bankRow({ isPending: true }), TODAY, true)).toBe(true);
        expect(isStatusStatic(uncleared, TODAY, false)).toBe(true);
    });
});

describe('the filter\'s match count and the end sentinel', () => {
    const BUCKETS = [{ count: 3 }, { count: 4 }, { count: 0 }];

    it('is the buckets\' total when a filter is active, and nothing when none is', () => {
        expect(filterResultCount({ search: 'q' }, BUCKETS)).toBe(7);
        expect(filterResultCount({ tags: ['x'] }, [])).toBe(0);
        expect(filterResultCount({}, BUCKETS)).toBeNull();
        // The subtree scope is not a filter.
        expect(filterResultCount({ includeSubcategories: true }, BUCKETS)).toBeNull();
    });

    it('labels the oldest sentinel with the last entry\'s posted date, a group\'s canonical leg included', () => {
        const newest = txnEntry(bankRow({ postedAt: '2026-05-10T00:00:00Z' }));
        const oldestFlat = txnEntry(bankRow({ postedAt: '2025-01-03T00:00:00Z' }));
        const oldestGroup = groupEntry('g', [bankRow({ postedAt: '2024-02-04T00:00:00Z' })]);

        expect(oldestPostedAtLabelOf([newest, oldestFlat])).toBe(formatLedgerDate('2025-01-03T00:00:00Z'));
        expect(oldestPostedAtLabelOf([newest, oldestGroup])).toBe(formatLedgerDate('2024-02-04T00:00:00Z'));
        expect(oldestPostedAtLabelOf([])).toBeNull();
    });
});

describe('a split parent\'s representative row', () => {
    const legs = (amounts: number[], over: Partial<BankRow> = {}): BankRow[] =>
        amounts.map((amount, i) => bankRow({
            id: `leg-${i}`, headerId: 'h-g', legIndex: i, amount, balanceAfter: 100 - i, ...over,
        }));

    it('takes the server\'s stored net, and the balance after the last line', () => {
        const parentRow = splitParentRow(legs([-6, -4], { headerAccountNetAmount: -10 }));

        expect(parentRow.amount).toBe(-10);
        expect(parentRow.balanceAfter).toBe(99);
        expect(parentRow.id).toBe('leg-0');
    });

    it('sums the lines when no net is stored, as doubles that do not add exactly', () => {
        // These two do not add exactly as doubles: the figure reaches the cell as it is, and the
        // cell prints it at the currency's places.
        expect(splitParentRow(legs([0.1, 0.2])).amount).toBe(0.1 + 0.2);
        expect(splitParentRow(legs([-0.1, -0.2])).amount).toBe(-(0.1 + 0.2));
    });

    it.each(MATRIX)('passes a stored net through untouched: %s', (_, p) => {
        const net = -(Number(p.quantity) * Number(p.buyPrice));

        expect(splitParentRow(legs([net / 2, net / 2], { headerAccountNetAmount: net })).amount).toBe(net);
    });

    it('has no net for a category\'s split paid in two currencies: a 0 stands in, and is never printed', () => {
        const mixed = [
            bankRow({ id: 'a', headerId: 'h-g', legIndex: 0, amount: -5, currencyCode: 'USD' }),
            bankRow({ id: 'b', headerId: 'h-g', legIndex: 1, amount: -500, currencyCode: 'JPY' }),
        ];

        expect(splitParentRow(mixed).amount).toBe(0);
    });

    it('carries the transaction\'s memo and tags, not the line\'s', () => {
        const parentRow = splitParentRow(legs([-1, -2], {
            memo: 'a line', headerMemo: 'the whole', tags: ['own'], headerTags: ['shared'],
            notesKind: 'splitSide',
        }));

        expect(parentRow.memo).toBe('the whole');
        expect(parentRow.tags).toEqual(['shared']);
    });
});

describe('the category trail', () => {
    const account = (id: string, name: string, parentId: string | null): AccountSummary =>
        ({ id, name, parentId }) as unknown as AccountSummary;
    const ACCOUNTS = [
        account('root', 'Food', null),
        account('mid', 'Eating out', 'root'),
        account('leaf', 'Lunch', 'mid'),
        account('loop-a', 'A', 'loop-b'),
        account('loop-b', 'B', 'loop-a'),
    ];

    it('walks the ancestors, nearest last, leaf excluded', () => {
        expect(categoryTrailOf(ACCOUNTS, 'leaf', 'mid')).toEqual([
            { id: 'root', name: 'Food' },
            { id: 'mid', name: 'Eating out' },
        ]);
        expect(categoryTrailOf(ACCOUNTS, 'root', null)).toEqual([]);
        expect(categoryTrailOf(ACCOUNTS, 'root', undefined)).toEqual([]);
    });

    it('stops at a parent the list does not have, and at a cycle', () => {
        expect(categoryTrailOf(ACCOUNTS, 'orphan', 'gone')).toEqual([]);
        expect(categoryTrailOf(ACCOUNTS, 'loop-a', 'loop-b')).toEqual([{ id: 'loop-b', name: 'B' }]);
    });
});

describe('selection', () => {
    const a = bankRow({ id: 'leg-a', headerId: 'h-a', createdAt: '2026-05-01T00:00:00Z' });
    const b = bankRow({ id: 'leg-b', headerId: 'h-b', createdAt: '2026-05-02T00:00:00Z', isReadOnly: true });
    const owned = bankRow({
        id: 'leg-o', headerId: 'h-o', createdAt: '2026-05-04T00:00:00Z', derivedAction: 'buy',
    });
    const xfr = bankRow({ id: 'leg-x', headerId: 'h-x', derivedAction: 'Xfr' });
    const g1 = bankRow({ id: 'leg-g1', headerId: 'h-g', createdAt: '2026-05-03T00:00:00Z', legIndex: 0 });
    const g2 = bankRow({ id: 'leg-g2', headerId: 'h-g', createdAt: '2026-05-03T00:00:00Z', legIndex: 1 });
    const ROWS: DisplayRow<BankRow>[] = [
        flat(a),
        flat(bankRow({ id: 'leg-a2', headerId: 'h-a' })),
        parent('g-1', [g1, g2], true),
        line(g1),
        line(g2),
        flat(b),
        flat(owned),
        flat(xfr),
    ];
    const explicit = (...headerIds: string[]): SelectionRequest =>
        ({ kind: 'explicit', accountId: CHECKING_A, headerIds });
    const all: SelectionRequest = {
        kind: 'all', accountId: CHECKING_A, statusFilter: 'all', selectedAt: '2026-05-15T00:00:00Z', excludeIds: [],
    };

    it('orders the selectable header ids by display order, once each for neighbours, a split\'s lines with their parent', () => {
        expect(orderedHeaderIds(ROWS)).toEqual(['h-a', 'h-g', 'h-b', 'h-o', 'h-x']);
    });

    it('lists each selectable header once, with its createdAt', () => {
        expect(visibleRowsForSelection(ROWS)).toEqual([
            { headerId: 'h-a', createdAt: '2026-05-01T00:00:00Z' },
            { headerId: 'h-g', createdAt: '2026-05-03T00:00:00Z' },
            { headerId: 'h-b', createdAt: '2026-05-02T00:00:00Z' },
            { headerId: 'h-o', createdAt: '2026-05-04T00:00:00Z' },
            { headerId: 'h-x', createdAt: expect.any(String) },
        ]);
    });

    it('finds a read-only row in an explicit selection only', () => {
        expect(selectionIncludesReadOnlyRow(explicit('h-a', 'h-b'), ROWS)).toBe(true);
        expect(selectionIncludesReadOnlyRow(explicit('h-a'), ROWS)).toBe(false);
        expect(selectionIncludesReadOnlyRow(explicit('h-unloaded'), ROWS)).toBe(false);
        // The server restricts a select-all to rows this register can edit.
        expect(selectionIncludesReadOnlyRow(all, ROWS)).toBe(false);
    });

    it('probes plain rows only: a split parent is the owning side and is never the refusal', () => {
        const readOnlyParent: DisplayRow<BankRow>[] = [
            parent('g-9', [bankRow({ headerId: 'h-ro', isReadOnly: true })]),
        ];

        expect(selectionIncludesReadOnlyRow(explicit('h-ro'), readOnlyParent)).toBe(false);
    });

    describe('Move', () => {
        it('is refused for an investment-owned row on an account register, with the sentence that says why', () => {
            expect(moveRefusal(explicit('h-a', 'h-o'), ROWS, false)).toBe(BANK_BULK_REFUSALS.move);
        });

        it('is allowed on a category register, where no holding derives from the leg', () => {
            expect(moveRefusal(explicit('h-o'), ROWS, true)).toBeNull();
        });

        it('is allowed for a plain transfer\'s leg (derived Xfr is not an investment header)', () => {
            expect(moveRefusal(explicit('h-x'), ROWS, false)).toBeNull();
        });

        it('is allowed for a read-only split line: a move touches only the legs on this account', () => {
            expect(moveRefusal(explicit('h-b'), ROWS, false)).toBeNull();
        });

        it('is never refused in all-mode, or for rows the window has not loaded', () => {
            expect(moveRefusal(all, ROWS, false)).toBeNull();
            expect(moveRefusal(explicit('h-unloaded'), ROWS, false)).toBeNull();
        });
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
        expect(selectedSumOf(summary({ currencyCode: 'KWD' }), null).currency).toBeNull();
    });
});

describe('the bulk refusals', () => {
    it('word each refusal as the desktop bar always has, and Delete\'s title says so only when refused', () => {
        expect(BANK_BULK_REFUSALS).toEqual({
            delete: 'Selection includes rows whose canonical owner is elsewhere (investment header, or split counter-side). Delete those from the source register.',
            accept: 'Selection includes rows whose canonical owner is elsewhere (investment header, or split counter-side). Accept those from the source register.',
            unhide: 'Selection includes rows whose canonical owner is elsewhere (investment header, or split counter-side). Unhide those from the source register.',
            move: 'Selection includes an investment transaction. Moving its leg off the brokerage would leave the holdings behind — recategorise it from the category\'s register instead.',
            edit: 'Selection includes rows whose canonical owner is elsewhere (investment header, or split counter-side). Edit those from the source register.',
        });
        expect(bankBulkDeleteTitle(true)).toBe(BANK_BULK_REFUSALS.delete);
        expect(bankBulkDeleteTitle(false)).toBe('Delete the active selection');
    });
});
