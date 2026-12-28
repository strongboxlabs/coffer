import { useMemo, useState } from 'react';
import { todayInputValue } from '@/lib/dates';
import type { LedgerInvestmentAction } from '@/lib/types';
import { isDividendAction, type DraftDefaults } from '../accountDefaults';
import {
    applyLinkedEdit, NOTHING_DERIVED, type LinkedFigure, type LinkedFlags,
} from '../linkedFigures';
import { type InvestmentTxnDraft, validate, type ValidationErrors } from '../validation';

/**
 * Draft + validation state for the investment editor. Lifted into
 * the orchestrator so per-field components stay controlled (value /
 * onChange) with no internal state — easy to test, no sync issues.
 *
 * The hook owns:
 *   - the current draft object,
 *   - per-field setters,
 *   - re-derived validation errors (`useMemo` over draft),
 *   - a `dirty` flag the orchestrator uses to gate the unsaved-
 *     changes confirm prompt on cancel.
 */
export interface InvestmentTxnDraftHook {
    draft: InvestmentTxnDraft;
    errors: ValidationErrors;
    /** True iff any field has been changed since the initial draft. */
    dirty: boolean;
    /** True iff every required field per the action × matrix is
     * filled AND no per-field error is set. The orchestrator uses
     * this to disable the Save button. */
    isValid: boolean;
    /** Picks the action. The brokerage follows it: the seed's on a transfer of
     *  shares (its source), the register's on every other action. */
    setAction:             (next: LedgerInvestmentAction | null) => void;
    setPostedAt:           (next: string) => void;
    setTransactedAt:       (next: string) => void;
    setPayee:              (next: string) => void;
    setMemo:               (next: string) => void;
    setCheckNumber:        (next: string) => void;
    setSecurityId:         (next: string | null) => void;
    setShares:             (next: number | null) => void;
    setPrice:              (next: number | null) => void;
    setAmount:             (next: number | null) => void;
    setCategoryAccountId:  (next: string | null) => void;
    /** Picks the transfer account. Another account drops the second amount (ADR-0114
     *  D14): one that comes back is prefilled afresh, as for a new entry. */
    setTransferAccountId:  (next: string | null) => void;
    /** The second amount's magnitude; `fixed` when typed (the prefill passes false). */
    setTransferAmount:     (next: number | null, fixed: boolean) => void;
    setFeeAccountId:       (next: string | null) => void;
    setFeeAmount:          (next: number | null) => void;
    setTags:               (next: readonly string[]) => void;
    /** Whether the share count held was worked out from the amount and price, not typed. */
    sharesDerived: boolean;
    /** Whether the Amount held was worked out from shares × price, not typed or stored. */
    amountDerived: boolean;
    /**
     * An edit of Shares, Price or Amount, with what it implies for the other two
     * (linkedFigures.ts), applied in one update. The raw `setShares`, `setPrice` and
     * `setAmount` change only their own figure.
     */
    editLinked: (
        figure: LinkedFigure,
        value: number | null,
        context: { action: LedgerInvestmentAction; currency: string | null },
    ) => void;
    /** Reset to a fresh draft (cancel + start over). */
    reset: () => void;
}

function makeInitial(brokerageAccountId: string): InvestmentTxnDraft {
    return {
        brokerageAccountId,
        // The day it is where the person is (the day a date input shows), not the UTC day.
        postedAt: todayInputValue(),
        transactedAt: '',
        action: null,
        payee: '',
        memo: '',
        checkNumber: '',
        securityId: null,
        shares: null,
        price: null,
        amount: null,
        categoryAccountId: null,
        transferAccountId: null,
        feeAccountId: null,
        feeAmount: null,
        tags: [],
    };
}

export function useInvestmentTxnDraft(args: {
    brokerageAccountId: string;
    /**
     * Optional seed draft. When supplied, the editor starts in EDIT
     * mode prefilled from this value (typically produced by
     * <c>legsToDraft</c> against an existing header). When omitted,
     * starts in NEW mode with a blank draft.
     *
     * Pass a stable reference (e.g. memoize at the call site) — the
     * hook re-initialises whenever this changes.
     */
    initial?: InvestmentTxnDraft;
    /**
     * The account's default dividend and fee categories (FU-055), for a NEW
     * transaction only: pass null on an edit. Picking a dividend action fills an empty
     * Category, and typing a fee amount fills an empty fee category; a value already
     * chosen is never replaced, and one cleared stays cleared (the fill happens at
     * the pick or the first fee figure, not on every render).
     */
    defaults?: DraftDefaults | null;
}): InvestmentTxnDraftHook {
    const defaults = args.defaults ?? null;
    const initial = useMemo(
        () => args.initial ?? makeInitial(args.brokerageAccountId),
        [args.initial, args.brokerageAccountId],
    );
    // The draft and the two facts the Shares / Price / Amount link keeps beside it are one
    // state, so a linked edit moves all three in a single update.
    const [held, setHeld] = useState<{ draft: InvestmentTxnDraft; linked: LinkedFlags }>(
        () => ({ draft: initial, linked: NOTHING_DERIVED }),
    );
    const draft = held.draft;
    function setDraft(change: (prev: InvestmentTxnDraft) => InvestmentTxnDraft) {
        setHeld((prev) => {
            const next = change(prev.draft);
            return next === prev.draft ? prev : { ...prev, draft: next };
        });
    }

    const errors = useMemo(() => validate(draft), [draft]);
    const isValid = Object.keys(errors).length === 0;
    const dirty = useMemo(() => !shallowEqual(draft, initial), [draft, initial]);

    function update<K extends keyof InvestmentTxnDraft>(key: K, value: InvestmentTxnDraft[K]) {
        setDraft((prev) => ({ ...prev, [key]: value }));
    }

    return {
        draft,
        errors,
        dirty,
        isValid,
        // The brokerage follows the action (ADR-0119 D14). A transfer of shares is its
        // source's, which the seed names (opened from its destination, that is not the
        // register's account); every other action is the register's, so a transfer of
        // shares opened from its destination and changed to another action is saved
        // where the user is looking, not silently on the source. A transfer account
        // that would become the brokerage itself takes the brokerage being left, so a
        // cash transfer from the destination reads destination to source, and its
        // second amount is dropped as a changed transfer account drops it.
        setAction:             (v) => setDraft((prev) => {
            const brokerage = v === 'transfer_shares'
                ? initial.brokerageAccountId ?? args.brokerageAccountId
                : args.brokerageAccountId;
            // A dividend picked with no category chosen starts on the account's default.
            const withDefault = (next: InvestmentTxnDraft): InvestmentTxnDraft =>
                defaults?.dividendCategoryId != null
                && isDividendAction(v) && next.categoryAccountId === null
                    ? { ...next, categoryAccountId: defaults.dividendCategoryId }
                    : next;
            if (brokerage === prev.brokerageAccountId) return withDefault({ ...prev, action: v });
            if (prev.transferAccountId !== brokerage) {
                return withDefault({ ...prev, action: v, brokerageAccountId: brokerage });
            }
            const { transferAmount: _a, transferAmountFixed: _f, ...rest } = prev;
            return withDefault({
                ...rest, action: v, brokerageAccountId: brokerage,
                transferAccountId: prev.brokerageAccountId,
            });
        }),
        setPostedAt:           (v) => update('postedAt', v),
        setTransactedAt:       (v) => update('transactedAt', v),
        setPayee:              (v) => update('payee', v),
        setMemo:               (v) => update('memo', v),
        setCheckNumber:        (v) => update('checkNumber', v),
        setSecurityId:         (v) => update('securityId', v),
        setShares:             (v) => update('shares', v),
        setPrice:              (v) => update('price', v),
        setAmount:             (v) => update('amount', v),
        setCategoryAccountId:  (v) => update('categoryAccountId', v),
        setTransferAccountId:  (v) => setDraft((prev) => {
            if (prev.transferAccountId === v) return prev;
            const { transferAmount: _a, transferAmountFixed: _f, ...rest } = prev;
            return { ...rest, transferAccountId: v };
        }),
        setTransferAmount:     (v, fixed) => setDraft((prev) => ({
            ...prev, transferAmount: v, transferAmountFixed: fixed,
        })),
        setFeeAccountId:       (v) => update('feeAccountId', v),
        // The first fee figure typed starts an empty fee category on the account's
        // default: a fee needs both, so it fills when the fee exists, not before.
        setFeeAmount:          (v) => setDraft((prev) => ({
            ...prev,
            feeAmount: v,
            ...(defaults?.feeCategoryId != null
                && (prev.feeAmount ?? 0) <= 0 && (v ?? 0) > 0 && prev.feeAccountId === null
                ? { feeAccountId: defaults.feeCategoryId }
                : {}),
        })),
        setTags:               (v) => update('tags', v),
        sharesDerived:         held.linked.sharesDerived,
        amountDerived:         held.linked.amountDerived,
        editLinked:            (figure, value, context) => setHeld((prev) => {
            const next = applyLinkedEdit(
                prev.draft, { figure, value, action: context.action, currency: context.currency }, prev.linked);
            return { draft: next.draft, linked: next.flags };
        }),
        reset:                 () => setHeld({ draft: initial, linked: NOTHING_DERIVED }),
    };
}

function shallowEqual<T extends object>(a: T, b: T): boolean {
    const ak = Object.keys(a) as (keyof T)[];
    const bk = Object.keys(b) as (keyof T)[];
    if (ak.length !== bk.length) return false;
    for (const k of ak) {
        const av = a[k];
        const bv = b[k];
        // `tags` is the one array-valued field. Identity would make the draft
        // dirty the moment TagSelect hands back a new array with the same
        // contents — which it does when a tag is checked and then unchecked
        // again — and the unsaved-changes prompt would fire on cancel from an
        // untouched row.
        if (Array.isArray(av) && Array.isArray(bv)) {
            if (av.length !== bv.length) return false;
            if (av.some((x, i) => x !== bv[i])) return false;
            continue;
        }
        if (av !== bv) return false;
    }
    return true;
}
