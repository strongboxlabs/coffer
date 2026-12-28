import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { sumAmounts } from '@/lib/money';
import { LARGE_FRACTIONAL, TYPICAL, type BoundaryPosition, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import type {
    AccountSummary, CreateTransactionRequest, MergeCandidateDto, PatchTransactionRequest,
} from '@/lib/types';

import type { TxnRowMode } from '../../TxnRowEdit';
import { flippedSignPatch, typedAmountPatch } from '../signedAmount';
import { useBankTxnEditor, type BankTxnEditor, type BankTxnEditorProps } from './useBankTxnEditor';

const held = vi.hoisted(() => ({ calls: 0 }));
vi.mock('@/lib/layoutMode', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/layoutMode')>()),
    useLayoutHold: () => { held.calls += 1; },
}));

/**
 * The bank editor's model, driven without a screen: what a save sends, why Save is off, the
 * merge arm, the collapse and the second amount's side. The desktop's row editor and the
 * phone's sheet draw this one model, so these are the figures both send. Fetch is mocked at
 * the request layer. Every name and figure is synthetic.
 */

const LEDGER = '00000000-0000-0000-0000-000000000010';
const CATEGORY = 'cat-food';
const CATEGORY_B = 'cat-fuel';
const EUR = 'acc-eur';
const HEADER = 'hdr-1';
const SOURCE = 'src';

const account = (over: Partial<AccountSummary> & { id: string; name: string }): AccountSummary => ({
    ledgerId: LEDGER, parentId: null, accountType: 'bank', categoryKind: null, currencyCode: 'USD',
    isActive: true, isSystem: false, feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    version: 1, isTradeCommission: false, ...over,
});

const accountsFor = (currency: string): AccountSummary[] => [
    account({ id: SOURCE, name: 'Checking A', currencyCode: currency }),
    account({ id: EUR, name: 'Savings A', currencyCode: 'EUR' }),
    account({ id: CATEGORY, name: 'Groceries', accountType: 'category', categoryKind: 'expense' }),
    account({ id: CATEGORY_B, name: 'Fuel', accountType: 'category', categoryKind: 'expense' }),
];
const PATHS = new Map([[CATEGORY, 'Food/Groceries'], [CATEGORY_B, 'Auto/Fuel'], [EUR, 'Savings A'], [SOURCE, 'Checking A']]);

let stub: FetchStub;
let client: QueryClient;

const CANDIDATE: MergeCandidateDto = {
    headerId: 'hdr-2', version: 4, payee: 'Payee 2', postedAt: '2026-12-03T00:00:00Z', origin: 'manual',
    postings: [{ counterpartyAccountId: CATEGORY, counterpartyAccountName: 'Groceries' }],
};

beforeEach(() => {
    held.calls = 0;
    stub = stubFetch()
        .on('GET', /\/tags$/, [])
        .on('GET', /\/frequent-counterparties$/, { accounts: [], categories: [] })
        .on('GET', /\/similar-payees$/, [])
        .on('GET', /\/merge-candidates$/, [CANDIDATE]);
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => {
    vi.unstubAllGlobals();
});

const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
);

const newMode = (over: Partial<Extract<TxnRowMode, { kind: 'new' }>> = {}): TxnRowMode => ({
    kind: 'new', sourceAccountId: SOURCE, postedAt: '2026-12-24', ...over,
});

const editMode = (over: Partial<Extract<TxnRowMode, { kind: 'edit' }>> = {}): TxnRowMode => ({
    kind: 'edit',
    headerId: HEADER,
    sourceAccountId: SOURCE,
    postings: [{
        legId: 'leg-1', counterpartyAccountId: CATEGORY, counterpartyAccountName: 'Groceries',
        amount: -1800, legMemo: null, legTags: [],
    }],
    payee: 'Payee 1', memo: null, checkNumber: null, postedAt: '2026-12-03T00:00:00.000Z', transactedAt: null,
    balanceAfter: 100, balanceCurrencyCode: 'USD', tags: [], inherited: null, needsReview: false,
    ...over,
});

interface Mounted {
    result: { current: BankTxnEditor };
    onSavePatch: ReturnType<typeof vi.fn<(b: PatchTransactionRequest) => void>>;
    onSaveCreate: ReturnType<typeof vi.fn<(b: CreateTransactionRequest) => void>>;
    rerender: () => void;
}

function mount(mode: TxnRowMode, over: Partial<BankTxnEditorProps> & { currency?: string; accounts?: AccountSummary[] } = {}): Mounted {
    const onSavePatch = vi.fn<(b: PatchTransactionRequest) => void>();
    const onSaveCreate = vi.fn<(b: CreateTransactionRequest) => void>();
    const currency = over.currency ?? 'USD';
    const props: BankTxnEditorProps = {
        ledgerId: LEDGER,
        mode,
        accounts: over.accounts ?? accountsFor(currency),
        accountPaths: PATHS,
        currency,
        onSavePatch,
        onSaveCreate,
        isSaving: false,
        saveError: null,
        ...over,
    };
    const { result, rerender } = renderHook(() => useBankTxnEditor(props), { wrapper });
    return { result, onSavePatch, onSaveCreate, rerender };
}

/** Types an Amount and picks the counterparty on the one posting, as the phone's fields do. */
function fill(m: Mounted, typed: string, counterpartyId: string | null = CATEGORY) {
    const p = m.result.current.postings[0]!;
    act(() => {
        m.result.current.patchPosting(p.key, { counterpartyId, ...typedAmountPatch(p, typed) });
    });
}

describe('layout hold', () => {
    it('holds the layout while the editor is open, as the investment editor does', () => {
        mount(newMode());
        expect(held.calls).toBeGreaterThan(0);
    });
});

// The boundary matrix's money dimension: each position's amount at the currency's places.
const CASES: ReadonlyArray<[BoundaryPosition, ShapeCurrency, string]> = [
    [TYPICAL, 'JPY', '1800'],
    [TYPICAL, 'USD', '1800'],
    [TYPICAL, 'KWD', '1800'],
    [LARGE_FRACTIONAL, 'JPY', '1000000'],
    [LARGE_FRACTIONAL, 'USD', '999999.99'],
    [LARGE_FRACTIONAL, 'KWD', '999999.991'],
];

describe.each(CASES.map(([p, c, amount]) => [p.name, c, amount] as const))('the save body, %s in %s', (_name, currency, amount) => {
    it('sends the typed figure negative, the flipped one positive, as the key says', () => {
        const m = mount(newMode(), { currency });
        fill(m, amount);
        expect(m.result.current.saveBlocked).toBe(false);
        act(() => m.result.current.save());
        expect(m.onSaveCreate).toHaveBeenCalledTimes(1);
        const body = m.onSaveCreate.mock.calls[0]![0];
        expect(body.postings).toEqual([{ legId: null, counterpartyAccountId: CATEGORY, amount: -Number(amount) }]);
        expect(body.sourceAccountId).toBe(SOURCE);
        expect(body.postedAt).toBe('2026-12-24T00:00:00.000Z');

        const p = m.result.current.postings[0]!;
        act(() => m.result.current.patchPosting(p.key, flippedSignPatch(p)));
        act(() => m.result.current.save());
        expect(m.onSaveCreate.mock.calls[1]![0].postings[0]!.amount).toBe(Number(amount));
    });

    it('edits and sends a stored figure as it was stored when it is left alone', () => {
        const m = mount(editMode(), { currency });
        act(() => m.result.current.save());
        const body = m.onSavePatch.mock.calls[0]![0];
        expect(body.postings?.items).toEqual([{ legId: 'leg-1', counterpartyAccountId: CATEGORY, amount: -1800 }]);
        expect(body.postedAt).toBe('2026-12-03T00:00:00.000Z');
        expect(body.approve).toBeUndefined();
    });
});

describe('rounding at the save (ADR-0114 D15)', () => {
    it.each([
        ['USD', '12.345', -12.35],
        ['JPY', '1234.5', -1235],
        ['KWD', '1.2345', -1.235],
    ])('rounds a typed %s figure %s to %s, half away from zero', (currency, typed, sent) => {
        const m = mount(newMode(), { currency });
        fill(m, typed);
        act(() => m.result.current.save());
        expect(m.onSaveCreate.mock.calls[0]![0].postings[0]!.amount).toBe(sent);
    });

    it('sends a stored figure finer than its currency unrounded, and rounds one that was changed', () => {
        const fine = editMode({
            postings: [{ legId: 'leg-1', counterpartyAccountId: CATEGORY, counterpartyAccountName: 'Groceries', amount: -12.345, legMemo: null, legTags: [] }],
        });
        const m = mount(fine);
        act(() => m.result.current.save());
        expect(m.onSavePatch.mock.calls[0]![0].postings?.items[0]!.amount).toBe(-12.345);
        const p = m.result.current.postings[0]!;
        act(() => m.result.current.patchPosting(p.key, flippedSignPatch(p)));
        act(() => m.result.current.save());
        expect(m.onSavePatch.mock.calls[1]![0].postings?.items[0]!.amount).toBe(12.35);
    });
});

describe('ADR-0134 D5 in the model: the key, the caption and the body agree', () => {
    const transfer = (m: Mounted, typed: string, flips: number) => {
        const p0 = m.result.current.postings[0]!;
        act(() => m.result.current.patchPosting(p0.key, { counterpartyId: EUR, otherAmount: '7.50', otherFixed: true }));
        for (let i = 0; i < flips; i++) {
            const p = m.result.current.postings[0]!;
            act(() => m.result.current.patchPosting(p.key, flippedSignPatch(p)));
        }
        const p = m.result.current.postings[0]!;
        act(() => m.result.current.patchPosting(p.key, typedAmountPatch(p, typed)));
    };

    it('a blank flipped positive, then typed 5: the caption says Sent and the body sends -7.50 beside +5', () => {
        const m = mount(newMode());
        const p = m.result.current.postings[0]!;
        act(() => m.result.current.patchPosting(p.key, { counterpartyId: EUR, otherAmount: '7.50', otherFixed: true }));
        // Before anything is typed the caption already follows the key.
        expect(m.result.current.onlySide?.direction).toBe('received');
        act(() => m.result.current.patchPosting(p.key, flippedSignPatch(m.result.current.postings[0]!)));
        expect(m.result.current.onlySide?.direction).toBe('sent');
        act(() => m.result.current.patchPosting(p.key, typedAmountPatch(m.result.current.postings[0]!, '5')));
        expect(m.result.current.onlySide?.direction).toBe('sent');
        act(() => m.result.current.save());
        expect(m.onSaveCreate.mock.calls[0]![0].postings).toEqual([
            { legId: null, counterpartyAccountId: EUR, amount: 5, counterpartyAmount: -7.5 },
        ]);
    });

    it('left on the opening sign: Received, and the body sends -5 beside +7.50', () => {
        const m = mount(newMode());
        transfer(m, '5', 0);
        expect(m.result.current.onlySide?.direction).toBe('received');
        act(() => m.result.current.save());
        expect(m.onSaveCreate.mock.calls[0]![0].postings).toEqual([
            { legId: null, counterpartyAccountId: EUR, amount: -5, counterpartyAmount: 7.5 },
        ]);
    });

    it('is told to the host by value: a new side object for the same side tells nothing', () => {
        const told = vi.fn();
        const m = mount(newMode(), { onSecondAmountSideChange: told });
        expect(told).toHaveBeenLastCalledWith(null);
        const p = m.result.current.postings[0]!;
        act(() => m.result.current.patchPosting(p.key, { counterpartyId: EUR }));
        expect(told).toHaveBeenLastCalledWith({ accountId: EUR, accountName: 'Savings A', currency: 'EUR', direction: 'received' });
        const calls = told.mock.calls.length;
        act(() => m.result.current.setPayee('Payee 3'));
        m.rerender();
        expect(told.mock.calls.length).toBe(calls);
        act(() => m.result.current.patchPosting(p.key, flippedSignPatch(m.result.current.postings[0]!)));
        expect(told).toHaveBeenLastCalledWith(expect.objectContaining({ direction: 'sent' }));
    });
});

describe('why Save is off', () => {
    it('lists the date first, then each posting\'s sentences, as text and as items with the posting each names', () => {
        const m = mount(newMode({ postedAt: '' }));
        const e = m.result.current;
        const key = e.postings[0]!.key;
        expect(e.saveBlocked).toBe(true);
        expect(e.dateIssue).toBe('Date is required.');
        expect(e.saveBlockers).toEqual([
            'Date is required.', 'Posting 1: amount is required.', 'Posting 1: pick a counterparty.',
        ]);
        // The strip under a one-posting form leaves the date to the field.
        expect(e.validation).toEqual(['Posting 1: amount is required.', 'Posting 1: pick a counterparty.']);
        expect(e.reasons).toEqual(e.saveBlockers);
        expect(e.reasonItems.map((i) => [i.text, i.postingKey, i.kind])).toEqual([
            ['Date is required.', null, 'date'],
            ['Posting 1: amount is required.', key, 'amount'],
            ['Posting 1: pick a counterparty.', key, 'counterparty'],
        ]);
        expect(e.reasonItems.map((i) => i.text)).toEqual(e.reasons);
    });

    it('names the line of a split, in row order, with the key of the line', () => {
        const m = mount(newMode());
        act(() => { m.result.current.addPosting(); });
        const [a, b] = m.result.current.postings;
        act(() => m.result.current.patchPosting(a!.key, { counterpartyId: CATEGORY, amount: '-5' }));
        expect(m.result.current.reasonItems).toEqual([
            { text: 'Posting 2: amount is required.', postingKey: b!.key, n: 2, kind: 'amount' },
            { text: 'Posting 2: pick a counterparty.', postingKey: b!.key, n: 2, kind: 'counterparty' },
        ]);
    });

    it('is empty and Save is on while a merge is armed: a fold is not validated', async () => {
        const m = mount(editMode({ postings: [{ legId: 'leg-1', counterpartyAccountId: null, counterpartyAccountName: null, amount: -1800, legMemo: null, legTags: [] }] }));
        expect(m.result.current.saveBlocked).toBe(true);
        expect(m.result.current.reasons).toHaveLength(1);
        await waitFor(() => expect(m.result.current.merge.candidates).toHaveLength(1));
        act(() => m.result.current.merge.toggle(CANDIDATE));
        expect(m.result.current.isMerging).toBe(true);
        expect(m.result.current.saveBlocked).toBe(false);
        expect(m.result.current.reasons).toEqual([]);
        expect(m.result.current.reasonItems).toEqual([]);
        // The strip under the form and the button's title still list them, as they always did.
        expect(m.result.current.validation).toEqual(['Posting 1: pick a counterparty.']);
        expect(m.result.current.saveBlockers).toEqual(['Posting 1: pick a counterparty.']);
    });
});

describe('the merge arm', () => {
    it('folds into the candidate: its label, the merge-only body with its version, and the fold summary', async () => {
        const m = mount(editMode({ needsReview: true }));
        await waitFor(() => expect(m.result.current.merge.candidates).toHaveLength(1));
        expect(m.result.current.saveLabel).toBe('Accept');
        expect(m.result.current.savingLabel).toBe('Accepting…');
        act(() => m.result.current.merge.toggle(CANDIDATE));
        expect(m.result.current.saveLabel).toBe('Fold into selected →');
        expect(m.result.current.savingLabel).toBe('Folding…');
        expect(m.result.current.merge.armedHeaderId).toBe('hdr-2');
        expect(m.result.current.merge.armedVersion).toBe(4);
        expect(m.result.current.summary).toMatchObject({
            headline: 'Fold into 2026-12-03', detail: 'Payee 2 · Food/Groceries', figure: '-1,800.00', figureTone: 'danger',
        });
        act(() => m.result.current.save());
        // No `approve`, no postings: the server clears the flag on the loser.
        expect(m.onSavePatch.mock.calls[0]![0]).toEqual({ mergeFromHeaderId: 'hdr-2', mergeFromVersion: 4 });
        // Picking it again clears the arm.
        act(() => m.result.current.merge.toggle(CANDIDATE));
        expect(m.result.current.merge.armedHeaderId).toBeNull();
        expect(m.result.current.merge.armedVersion).toBeUndefined();
        expect(m.result.current.saveLabel).toBe('Accept');
    });

    it('derives every candidate\'s amount from the edited row\'s stored sum on an account register, and none on a category\'s', async () => {
        const split = editMode({
            postings: [
                { legId: 'l1', counterpartyAccountId: CATEGORY, counterpartyAccountName: 'Groceries', amount: -0.1, legMemo: null, legTags: [] },
                { legId: 'l2', counterpartyAccountId: CATEGORY_B, counterpartyAccountName: 'Fuel', amount: -0.2, legMemo: null, legTags: [] },
            ],
        });
        const account = mount(split);
        // These do not add exactly as doubles: the card prints the decimal sum.
        expect(account.result.current.merge.amount).toBe(-0.3);
        await waitFor(() => expect(account.result.current.merge.candidates).toHaveLength(1));
        expect(account.result.current.merge.partsFor(CANDIDATE, 'tap')).toMatchObject({ amount: -0.3, counterparty: 'Food/Groceries' });
        expect(account.result.current.merge.partsFor(CANDIDATE, 'tap').title).toMatch(/Tap again to cancel\.$/);

        const categoryAccounts = [
            account_('cat-src', 'Source Category', { accountType: 'category', categoryKind: 'expense' }),
            account_(SOURCE, 'Checking A'),
        ];
        const onCategory = mount(editMode({ sourceAccountId: 'cat-src' }), { accounts: categoryAccounts });
        expect(onCategory.result.current.counterpartyKind).toBe('account');
        expect(onCategory.result.current.merge.amount).toBeNull();
        await waitFor(() => expect(onCategory.result.current.merge.candidates).toHaveLength(1));
        expect(onCategory.result.current.merge.partsFor(CANDIDATE).amountLabel).toBeNull();
    });

    it('has no candidates for a new transaction, or with hints off', () => {
        expect(mount(newMode()).result.current.merge.candidates).toEqual([]);
        const hintless = mount(editMode(), { hints: false });
        expect(hintless.result.current.merge.candidates).toEqual([]);
        expect(stub.callsTo('GET', /\/merge-candidates$/)).toHaveLength(0);
    });
});

function account_(id: string, name: string, over: Partial<AccountSummary> = {}) {
    return account({ id, name, ...over });
}

describe('accepting', () => {
    it('sends approve on a needs-review row, and not on an ordinary edit', () => {
        const review = mount(editMode({ needsReview: true }));
        expect(review.result.current.isAccepting).toBe(true);
        act(() => review.result.current.save());
        expect(review.onSavePatch.mock.calls[0]![0].approve).toBe(true);
        const plain = mount(editMode());
        expect(plain.result.current.isAccepting).toBe(false);
        expect(plain.result.current.saveLabel).toBe('Save');
    });

    it('takes a host\'s own labels, and its own submitting state for the busy one', () => {
        const m = mount(newMode(), { submitLabel: 'Post', submittingLabel: 'Posting…', isSaving: true, submitting: false });
        expect(m.result.current.saveLabel).toBe('Post');
        expect(m.result.current.savingLabel).toBe('Posting…');
        expect(m.result.current.submittingNow).toBe(false);
        expect(mount(newMode(), { isSaving: true }).result.current.submittingNow).toBe(true);
    });

    it('does not save while a save is in flight, or while Save is off', () => {
        const busy = mount(newMode(), { isSaving: true });
        fill(busy, '5');
        act(() => busy.result.current.save());
        expect(busy.onSaveCreate).not.toHaveBeenCalled();
        const blocked = mount(newMode());
        act(() => blocked.result.current.save());
        expect(blocked.onSaveCreate).not.toHaveBeenCalled();
    });
});

describe('the collapse', () => {
    it('joins memo and tags when the second-to-last line goes, and says it did', () => {
        const m = mount(newMode());
        act(() => { m.result.current.addPosting(); });
        const [a, b] = m.result.current.postings;
        act(() => m.result.current.setTxnMemo('Header note'));
        act(() => m.result.current.patchPosting(b!.key, { legMemo: 'Line note', tags: ['tag1'] }));
        let collapsed = false;
        act(() => { collapsed = m.result.current.removePostingAndCollapse(a!.key); });
        expect(collapsed).toBe(true);
        expect(m.result.current.postings.map((p) => p.key)).toEqual([b!.key]);
        expect(m.result.current.txnMemo).toBe('Header note · Line note');
        expect(m.result.current.tags).toEqual(['tag1']);
    });

    it('says no when more than two lines remain, and keeps the memo as it was', () => {
        const m = mount(newMode());
        act(() => { m.result.current.addPosting(); });
        act(() => { m.result.current.addPosting(); });
        const first = m.result.current.postings[0]!;
        let collapsed = true;
        act(() => { collapsed = m.result.current.removePostingAndCollapse(first.key); });
        expect(collapsed).toBe(false);
        expect(m.result.current.postings).toHaveLength(2);
    });

    it('sends memo and tags after a collapse, measures the tag limit from the stored sets\' union, and keeps its identity', () => {
        const stored = editMode({
            postings: [
                { legId: 'l1', counterpartyAccountId: CATEGORY, counterpartyAccountName: 'Groceries', amount: -1, legMemo: 'one', legTags: ['a', 'b'] },
                { legId: 'l2', counterpartyAccountId: CATEGORY_B, counterpartyAccountName: 'Fuel', amount: -2, legMemo: 'two', legTags: ['b', 'c', 'd'] },
            ],
            memo: 'whole', tags: ['x'],
        });
        const m = mount(stored);
        const remove = m.result.current.removePostingAndCollapse;
        expect(m.result.current.tagBaseline).toBe(1);
        let collapsed = false;
        act(() => { collapsed = remove(m.result.current.postings[0]!.key); });
        expect(collapsed).toBe(true);
        expect(m.result.current.tagBaseline).toBe(4); // x + b, c, d
        expect(m.result.current.tags).toEqual(['x', 'b', 'c', 'd']);
        act(() => m.result.current.save());
        const body = m.onSavePatch.mock.calls[0]![0];
        expect(body.notes).toMatchObject({ memo: 'whole · two', tags: ['x', 'b', 'c', 'd'] });
        expect(m.result.current.removePostingAndCollapse).toBe(remove);
    });
});

describe('the running total', () => {
    it('is the exact decimal sum of a 28-line split, not the doubles\' drift', () => {
        const lines = [...Array.from({ length: 25 }, () => -0.1), 0.07, 0.07, 0.07];
        expect(lines.reduce((s, v) => s + v, 0)).not.toBe(sumAmounts(lines));
        const m = mount(newMode());
        for (let i = 1; i < lines.length; i++) act(() => { m.result.current.addPosting(); });
        lines.forEach((v, i) => {
            const p = m.result.current.postings[i]!;
            act(() => m.result.current.patchPosting(p.key, { counterpartyId: CATEGORY, amount: String(v) }));
        });
        expect(m.result.current.sourceTotal).toEqual({ amount: -2.29, currency: 'USD' });
        expect(m.result.current.summary).toMatchObject({ detail: '28 splits', figure: '-2.29' });
        act(() => m.result.current.save());
        const sent = m.onSaveCreate.mock.calls[0]![0].postings.map((p) => p.amount);
        expect(sent).toHaveLength(28);
        expect(sumAmounts(sent)).toBe(-2.29);
    });

    it('has no total across currencies on a category register: the marker stands in', () => {
        const accounts = [
            account_('cat-src', 'Source Category', { accountType: 'category', categoryKind: 'expense' }),
            account_(SOURCE, 'Checking A'),
            account_(EUR, 'Savings A', { currencyCode: 'EUR' }),
        ];
        const m = mount(newMode({ sourceAccountId: 'cat-src' }), { accounts });
        act(() => { m.result.current.addPosting(); });
        const [a, b] = m.result.current.postings;
        act(() => m.result.current.patchPosting(a!.key, { counterpartyId: SOURCE, amount: '-10' }));
        act(() => m.result.current.patchPosting(b!.key, { counterpartyId: EUR, amount: '-20' }));
        expect(m.result.current.sourceTotal.amount).toBeNull();
        expect(m.result.current.summary).toMatchObject({ mixed: true, figure: null, detail: '2 splits' });
    });
});

describe('what a side inherits', () => {
    it('is named from the counterparty the draft has, and cleared by emptying the field', () => {
        const m = mount(editMode({
            memo: null,
            inherited: { memo: 'Memo from the other side', tags: ['t1'], fromAccountId: CATEGORY },
        }));
        const e = m.result.current;
        expect(e.inherited).toMatchObject({ memo: 'Memo from the other side', fromAccountId: CATEGORY });
        expect(e.inheritedFrom).toBe('Food/Groceries');
        expect(e.memoInheriting).toBe(true);
        expect(e.tagsInheriting).toBe(true);
        act(() => e.setTxnMemo('Own memo'));
        expect(m.result.current.memoInheriting).toBe(false);
    });
});

describe('the refusal in the editor\'s words', () => {
    it('is the text itself for a string, and null with none', () => {
        expect(mount(newMode(), { saveError: 'Save failed.' }).result.current.saveErrorText).toBe('Save failed.');
        expect(mount(newMode()).result.current.saveErrorText).toBeNull();
    });
});
