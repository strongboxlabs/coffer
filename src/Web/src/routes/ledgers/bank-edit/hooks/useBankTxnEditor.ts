/**
 * The bank transaction editor's model: everything `TxnRowEdit` knows that is not a
 * screen. The draft, the queries that feed the fields, the validation, the merge arm, the
 * save body and the labels, so that the desktop's row editor and the phone's sheet draw
 * one model and send one body (the investment editor's twin is
 * `investment-edit/hooks/useInvestmentTxnEditor.ts`).
 *
 * WHAT IT DOES NOT HOLD, and why. The shell keeps what only a DOM can own:
 *
 *   * the outside-pointerdown effect, on the same component as the container ref it asks
 *     about (README, "Two things that must NOT move");
 *   * the Escape handler, `saveRef` (Enter in the memo presses the real Save), the memo's
 *     auto-fit, and the focus a collapse hands to "Split this transaction →";
 *   * the JSX, including `disabled={saveDisabled}` on Save.
 *
 * The similar-payees query lives here and the hook is called at the TOP of the shell, so it
 * is mounted for the editor's whole life: its enabling key derives from the SEED posting
 * count, and a query owned by the panel (which renders off the live count) would tear down
 * and refetch the moment "Split this transaction →" is pressed.
 *
 * The saves stay host-owned: `onSavePatch` / `onSaveCreate` are the host's, so this hook
 * holds no mutation and no write.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import {
    fetchFrequentCounterparties,
    fetchMergeCandidates,
    fetchSimilarPayees,
    fetchTags,
} from '@/lib/api';
import { tagCountCeiling, normalizeMemo, unionTags, type InheritedNotes } from '@/lib/annotations/notes';
import { pickableCounterparties } from '@/lib/accountPath';
import { counterpartyWords, type CounterpartyKind, type CounterpartyWords } from '@/lib/counterparty';
import { useLayoutHold } from '@/lib/layoutMode';
import { roundToMinorUnits, sumAmounts } from '@/lib/money';
import type { SecondAmountSide } from '@/lib/secondAmount';
import { taxDateToRequest } from '@/lib/taxDate';
import type {
    AccountSummary,
    CreateTransactionRequest,
    FrequentCounterpartiesResponse,
    MergeCandidateDto,
    PatchTransactionRequest,
    SimilarPayeeDto,
    TagDto,
    TransactionPosting,
} from '@/lib/types';

import type { TxnRowEditCommonProps } from '../../TxnRowEdit';
import { saveErrorWords } from '../../saveErrorWords';
import {
    bankMergeCandidateParts,
    mergeCandidateAmount,
    type BankMergeCandidateParts,
} from '../bankMergeCandidateParts';
import { bankSummary, type BankSummary } from '../bankSummary';
import { seedIsCreate, seedNotesBaseline } from '../draft';
import { inheritedAfterSave } from '../inheritedAfterSave';
import { buildNotes, collapseNotes, notesIssueItems, notesIssues } from '../notesBody';
import { postingCurrency } from '../postingCurrency';
import type { PostingDraft } from '../postingDraft';
import { bankReasonItems, type ReasonItem } from '../reasonItems';
import { secondAmountSide, secondAmountToSend } from '../secondAmount';
import { postedDateIssue, postingIssues, validatePostings, type PostingIssue } from '../validation';
import { useTxnRowDraft, type TxnRowDraftApi } from './useTxnRowDraft';

/** What the model needs of its host: the editor's own props, less what only the shell draws. */
export type BankTxnEditorProps = Pick<
    TxnRowEditCommonProps,
    | 'ledgerId' | 'mode' | 'accounts' | 'accountPaths' | 'currency'
    | 'onSavePatch' | 'onSaveCreate' | 'isSaving' | 'saveError'
    | 'submitLabel' | 'submittingLabel' | 'submitting'
    | 'hints' | 'onSecondAmountSideChange' | 'taxDate'
>;

const NO_TAGS: readonly TagDto[] = [];
const NO_SIMILAR: readonly SimilarPayeeDto[] = [];
const NO_CANDIDATES: readonly MergeCandidateDto[] = [];

export interface BankTxnEditor extends Pick<TxnRowDraftApi,
    | 'setPayee' | 'setTxnMemo' | 'setCheckNumber' | 'setPostedAt' | 'setTransactedAt' | 'setTags'
    | 'patchPosting' | 'addPosting' | 'reorderPostings' | 'movePosting' | 'focusKey' | 'setFocusKey'
> {
    // The draft.
    payee: string;
    txnMemo: string;
    checkNumber: string;
    postedAt: string;
    transactedAt: string;
    tags: readonly string[];
    postings: readonly PostingDraft[];
    /** True while the editor holds a new transaction (nothing stored to compare against). */
    isCreate: boolean;
    /**
     * Removes a line. Removing the second-to-last collapses the split to one posting: the
     * Memo and Tags fields take the joined memo and combined tags, and the tag limit
     * measures growth from what the collapse of the stored sets gives. Returns true when it
     * collapsed, so the screen can hand focus to the control that is left (the desktop's
     * "Split this transaction →"). Stable identity.
     */
    removePostingAndCollapse: (key: string) => boolean;

    // Tags.
    /** The size the transaction's tag limit measures growth from. */
    tagBaseline: number;
    /** The most tags the transaction's Tags field accepts. */
    tagCeiling: number;
    /** The most tags a line's Tags field accepts: its own baseline, not the transaction's. */
    lineTagCeiling: (p: Pick<PostingDraft, 'tagBaseline'>) => number;
    /** The ledger's tag dictionary, for the tag pickers. */
    allTags: readonly TagDto[];

    // What a one-posting side inherits, as the save will leave it.
    inherited: InheritedNotes | null;
    /** The other side's path, named by "from X"; null while no counterparty is picked. */
    inheritedFrom: string | null;
    memoInheriting: boolean;
    tagsInheriting: boolean;

    // Hints under Payee (edit mode, hints on).
    /** The similar-payee suggestions; empty while loading, for a split or a non-feed row. */
    similarPayees: readonly SimilarPayeeDto[];

    // Merge: fold the edited row into a settled candidate.
    merge: {
        candidates: readonly MergeCandidateDto[];
        /** The armed candidate's header id; null = no merge. */
        armedHeaderId: string | null;
        /** The armed candidate's version (FU-100); the merge names it beside the edited row's. */
        armedVersion: number | undefined;
        /** Arms a candidate, or clears it when it is the armed one. */
        toggle: (candidate: MergeCandidateDto) => void;
        /** The amount every candidate carries: the edited row's stored posting sum on an account's
         *  register, null on a category's (ADR-0134 E4). */
        amount: number | null;
        /** What a candidate's card says (`input`: how the card is pressed). */
        partsFor: (candidate: MergeCandidateDto, input?: 'click' | 'tap') => BankMergeCandidateParts;
        /** The armed candidate's parts, for the fold summary; null with no merge. */
        armedParts: BankMergeCandidateParts | null;
    };

    // Accounts and counterparties.
    /** Which side the register is on: the counterparty is a category on an account's register, an
     *  account on a category's. */
    counterpartyKind: CounterpartyKind;
    counterparty: CounterpartyWords;
    isEligibleCounterparty: (a: AccountSummary) => boolean;
    /** The currency each posting's Amount is typed and rounded in (ADR-0114 D14, D15). */
    currencyOf: (p: PostingDraft) => string;
    /** Which postings carry a second amount (ADR-0114 D13, D14): null for one without. */
    sideOf: (p: PostingDraft) => SecondAmountSide | null;
    /** The one posting's second amount while it has one; null on a split and for none. */
    onlySide: SecondAmountSide | null;
    /** The source account's most-used counterparties, pinned at the top of each picker. */
    frequent: FrequentCounterpartiesResponse | null;
    /** The posting's sum in the one currency its Amounts are in; `amount` is null across
     *  currencies, where no figure adds them (ADR-0114 D7). */
    sourceTotal: { amount: number | null; currency: string };

    // Why Save is off.
    /** The posting and tag-limit sentences: what the single-posting strip prints. */
    validation: readonly string[];
    /** The same defects, structured, one per defect with its posting's key and number. */
    issues: readonly PostingIssue[];
    /** "Date is required." while the date is blank. It is the header's, not a posting's. */
    dateIssue: string | null;
    /** The date's sentence first, then `validation`: what Save's title lists. */
    saveBlockers: readonly string[];
    /** Save is off: there are blockers and no merge is armed (a fold is not validated). */
    saveBlocked: boolean;
    /** The reasons a screen prints for Save being off: `saveBlockers`, empty while a merge is armed. */
    reasons: readonly string[];
    /** The same, as items carrying the posting each is about (ADR-0134 C23). */
    reasonItems: readonly ReasonItem[];

    // Saving.
    /** Runs the save (the merge fold when one is armed): the host's `onSaveCreate` / `onSavePatch`
     *  with the body. A no-op while a save is in flight or Save is off. */
    save: () => void;
    /** Save's label at rest, and while its own save is in flight. */
    saveLabel: string;
    savingLabel: string;
    isMerging: boolean;
    isAccepting: boolean;
    /** Whether Save shows its busy label: its own save, or the host's submit (`submitting`). */
    submittingNow: boolean;
    /** The last save's refusal, in the editor's words; null when there is none. */
    saveErrorText: string | null;

    /** The footer's summary: the fold's while a merge is armed. */
    summary: BankSummary;
    /** The same with the figure muted (an unposted amount: the series editor's). */
    summaryFor: (muted: boolean) => BankSummary;
}

export function useBankTxnEditor({
    ledgerId,
    mode,
    accounts,
    accountPaths,
    currency,
    onSavePatch,
    onSaveCreate,
    isSaving,
    saveError,
    submitLabel,
    submittingLabel,
    submitting,
    hints = true,
    onSecondAmountSideChange,
    taxDate = true,
}: BankTxnEditorProps): BankTxnEditor {
    // The layout holds still while an editor is open: a window change would swap the page
    // under it and drop the draft.
    useLayoutHold();

    // All editable state — the seven header/posting fields, the posting
    // mutators and the auto-focus marker. See hooks/useTxnRowDraft.ts for the three
    // properties (once-only seeding, synchronous addPosting, stable mutator identity)
    // that the consolidation had to preserve.
    const {
        draft: { payee, txnMemo, checkNumber, postedAt, transactedAt, tags, postings },
        setPayee,
        setTxnMemo,
        setCheckNumber,
        setPostedAt,
        setTransactedAt,
        setTags,
        patchPosting,
        addPosting,
        removePosting,
        reorderPostings,
        movePosting,
        focusKey,
        setFocusKey,
    } = useTxnRowDraft(
        mode,
        currency,
        // Read once, when the draft is seeded: the places a stored second amount is
        // seeded at.
        (id) => (id === null ? null : accounts.find((a) => a.id === id)?.currencyCode ?? null),
    );

    // What the editor opened with: a save sends only the notes that differ
    // from it (see bank-edit/notesBody.ts). Captured once, like the draft.
    const [notesBaseline] = useState(() => seedNotesBaseline(mode));
    const isCreate = seedIsCreate(mode);
    // The size the transaction's tag limit measures growth from: the stored
    // set, or what a collapse produced from the stored sets. Nothing is stored
    // for a create, so its limit counts from zero, as the server's does.
    const [tagBaseline, setTagBaseline] = useState(() => (isCreate ? 0 : notesBaseline.tags.length));
    // Set once a collapse fills the fields: from then on a save sends them.
    const [collapsed, setCollapsed] = useState(false);

    // Removing the second-to-last line collapses the split: the Memo and Tags
    // fields take the joined memo and the combined tags, so the user sees what
    // will be saved. Cancel discards it with everything else.
    //
    // Stable identity, like the draft's own mutators: it is handed to the
    // memoised split rows. The live values come through a ref.
    const collapseInputs = useRef({ postings, txnMemo, tags });
    useEffect(() => {
        collapseInputs.current = { postings, txnMemo, tags };
    }, [postings, txnMemo, tags]);
    const removePostingAndCollapse = useCallback((key: string): boolean => {
        const current = collapseInputs.current;
        const collapses = current.postings.length === 2;
        if (collapses) {
            const remaining = current.postings.find((p) => p.key !== key);
            if (remaining !== undefined) {
                const joined = collapseNotes(
                    { memo: current.txnMemo, tags: current.tags }, remaining);
                setTxnMemo(joined.memo);
                setTags(joined.tags);
                setCollapsed(true);
                // The limit measures growth from what the server's collapse of
                // the STORED sets would give, not from the edited ones.
                if (!isCreate) {
                    setTagBaseline(unionTags(notesBaseline.tags, remaining.stored?.tags ?? []).length);
                }
            }
        }
        removePosting(key);
        return collapses;
    }, [isCreate, notesBaseline, removePosting, setTxnMemo, setTags]);

    const accountName = (id: string | null): string | null =>
        id === null
            ? null
            : accountPaths.get(id) ?? accounts.find((a) => a.id === id)?.name ?? null;

    // The one-split inheritance hint, as the save will leave it: from the
    // counterparty the draft has, not the one stored, and nothing once the
    // stored posting is replaced (bank-edit/inheritedAfterSave.ts). Shown only
    // on one posting: a split's transaction values are its own.
    const inherited = mode.kind === 'edit' && postings.length === 1
        ? inheritedAfterSave(
            mode.inherited,
            mode.postings.length === 1 ? mode.postings[0]!.legId : null,
            postings[0]!,
        )
        : null;
    const inheritedFrom = accountName(inherited?.fromAccountId ?? null);
    // Emptying a field is the way back to the other side's value: the field
    // then inherits again, and says so.
    const memoInheriting = inherited !== null
        && inherited.memo !== null
        && normalizeMemo(txnMemo) === null;
    const tagsInheriting = inherited !== null && inherited.tags.length > 0 && tags.length === 0;

    // Slice 2c.6c: similar-payee recall. Static fetch at row-open
    // (per design — no typeahead refetch). The server returns
    // empty for non-bank-feed rows / no matches / non-single-
    // posting prior rows, so the chip row simply doesn't render
    // when the result is empty. Enabled only for edit-mode
    // single-posting opens; splits don't fit the one-chip = one-
    // (payee, category) shape Tier 1 returns.
    const editSingleHeaderId =
        hints && mode.kind === 'edit' && mode.postings.length === 1
            ? mode.headerId
            : null;
    const similarPayees = useQuery({
        queryKey: ['similar-payees', ledgerId, editSingleHeaderId],
        queryFn: () => fetchSimilarPayees(ledgerId, editSingleHeaderId!),
        enabled: editSingleHeaderId !== null,
        staleTime: Infinity, // static list, no refetch while editor is open
    });

    // Slice 2c.6d: merge candidates. Static fetch at row-open
    // (same UX as similar-payees — no typeahead). Surfaces
    // manual rows whose source-account aggregate matches the
    // target, within ±7 days. Picking one arms `mergeFromHeaderId`, and the next
    // save folds THIS row into the candidate, which survives as it was entered.
    // Nothing is copied into the form.
    //
    // Enabled for ANY edit-mode row (not just needs_review) —
    // the matching algorithm decides whether anything fits, and
    // empty results hide the panel. We use mode.headerId here
    // (not editSingleHeaderId) so split-target editors also see
    // the panel; the server still only returns rows whose
    // aggregated source amount matches.
    const editHeaderId = hints && mode.kind === 'edit' ? mode.headerId : null;
    const mergeCandidates = useQuery({
        queryKey: ['merge-candidates', ledgerId, editHeaderId],
        queryFn: () => fetchMergeCandidates(ledgerId, editHeaderId!),
        enabled: editHeaderId !== null,
        staleTime: Infinity,
    });
    // The picked candidate — set when the user picks a merge candidate, sent on the next
    // save, cleared by picking it again. Null = no merge. The form is left as the user had it.
    const [mergeFromHeaderId, setMergeFromHeaderId] = useState<string | null>(null);
    // The armed candidate's version (FU-100): the merge names it beside the edited row's.
    const [mergeFromVersion, setMergeFromVersion] = useState<number | undefined>(undefined);

    const sourceAccountId = mode.sourceAccountId;

    // The currency each posting's Amount is typed and rounded in (ADR-0114 D14, D15).
    // Stable while the accounts are, so the split rows it is handed to keep theirs.
    const currencyOf = useCallback(
        (p: PostingDraft) => postingCurrency(p.counterpartyId, sourceAccountId, accounts, currency),
        [sourceAccountId, accounts, currency],
    );

    // ADR-0043: counterparty selection is id-based via the shared
    // AccountCategoryPicker. Eligibility = the pickable set (active,
    // non-system) minus the source account; the picker displays an
    // existing counterparty's name from the FULL accounts map, so a
    // system-account counterparty (the bank-feed sync stamps every
    // incoming row with Uncategorized) still round-trips even though
    // it isn't offered for a fresh pick. That replaces the old
    // text → resolveCounterpartyId round-trip + its system-account
    // lookup workaround.
    const pickableCounterpartyIds = useMemo(() => {
        const ids = new Set<string>();
        for (const a of pickableCounterparties(accounts, accountPaths)) {
            if (a.id !== sourceAccountId) ids.add(a.id);
        }
        return ids;
    }, [accounts, accountPaths, sourceAccountId]);

    const isEligibleCounterparty = useMemo(
        () => (a: AccountSummary) => pickableCounterpartyIds.has(a.id),
        [pickableCounterpartyIds],
    );

    /**
     * Which side of the posting this editor is standing on.
     *
     * The field holds the COUNTERPARTY, so its name depends on the register:
     * an account's register faces categories, a CATEGORY's register faces
     * money accounts. Labelled "Category" on both, it named the wrong thing on
     * half of them — the same defect the register's own column header had, two
     * lines from the `counterpartyKind` that already made this distinction for
     * the filter picker.
     *
     * Decided ONCE here and handed down as a kind, not a label: the split
     * grid, each posting row and the validation hint all name the counterparty
     * too, and each had its own hard-coded "category" until it was threaded.
     */
    const counterpartyKind: CounterpartyKind = useMemo(
        () => (accounts.some((a) => a.id === sourceAccountId && a.accountType === 'category')
            ? 'account'
            : 'category'),
        [accounts, sourceAccountId],
    );
    const counterparty = counterpartyWords(counterpartyKind);

    /**
     * Which postings carry a second amount, the other account's own figure (ADR-0114
     * D13, D14), decided ONCE here beside `counterpartyKind` and handed down, as that
     * is: the one-posting field, each split line, the validation and the save all read
     * it. A real source and a real counterparty in different currencies; never a
     * category's register, nor a category counterparty (bank-edit/secondAmount.ts).
     * Stable while the accounts are, so the split rows it is handed to keep theirs.
     */
    const sideOf = useCallback(
        (p: PostingDraft): SecondAmountSide | null => secondAmountSide(p, {
            sourceAccountId,
            accounts,
            currency,
            accountName: (id) => accountPaths.get(id) ?? accounts.find((a) => a.id === id)?.name ?? id,
        }),
        [sourceAccountId, accounts, currency, accountPaths],
    );

    // The source account's most-used counterparties, pinned to the
    // top of each posting's picker (matches the investment editor).
    const frequentQuery = useQuery({
        queryKey: ['frequent-counterparties', ledgerId, sourceAccountId],
        queryFn: () => fetchFrequentCounterparties(ledgerId, sourceAccountId),
        staleTime: 60_000,
    });
    const frequent: FrequentCounterpartiesResponse | null =
        frequentQuery.data ?? null;

    // Ledger tag dictionary — powers the TagSelect list (existing
    // names + colour) and create-on-first-use. Shared cache
    // key with the register filter + colour provider.
    const tagsQuery = useQuery({
        queryKey: ['tags', ledgerId],
        queryFn: () => fetchTags(ledgerId),
        staleTime: 60_000,
    });

    // Live running total (informational; sum-constraint is per-
    // posting at the server, not across the transaction), in the one currency
    // every posting's Amount is in. On a category's register each posting is in
    // its paying account's currency, and when they differ there is no total, as
    // no figure adds currencies (ADR-0114 D7): `amount` is null and the editor
    // shows the mixed marker in its place.
    const sourceTotal = useMemo((): { amount: number | null; currency: string } => {
        const currencies = new Set(postings.map((p) => currencyOf(p)));
        if (currencies.size > 1) return { amount: null, currency };
        // Exactly, and a posting whose amount is not a number adds nothing, as before.
        const n = sumAmounts(postings.map((p) => Number(p.amount)));
        return { amount: n, currency: [...currencies][0] ?? currency };
    }, [postings, currencyOf, currency]);

    // Validation — Save is disabled until every posting parses to
    // a valid (parseable amount, recognised counterparty) shape.
    // Zero-amount postings ARE allowed: paycheck splits routinely
    // carry zero-amount line items (a tax surcharge, a retirement-plan
    // overflow, a bonus accrual) that flicker positive in some pay periods
    // and stay at zero in others. The DB places no constraint either; the
    // earlier "must be non-zero" client rule was an overreach that
    // locked users out of merging into any paycheck-style target.
    const validation = useMemo(
        () => [
            ...validatePostings(postings, sideOf),
            ...notesIssues({ tags, tagBaseline, postings }),
        ],
        [postings, tags, tagBaseline, sideOf],
    );
    // The same defects as data, for the splits grid: it marks the offending
    // ROW and its summary strip links to the offending FIELD, neither of which
    // a sentence can do. One rule set behind both — see bank-edit/validation.ts.
    const issues = useMemo(
        () => postingIssues(postings, counterpartyKind, sideOf),
        [postings, counterpartyKind, sideOf],
    );
    // When folding into a merge candidate, the editor's postings
    // / payee / memo are about to be discarded — they don't need
    // to validate. Save stays enabled purely on the merge stamp.
    // A save in flight is not a reason to disable it: Save is then
    // pending, keeping focus and refusing a second press (pending.ts).
    //
    // A blank Date is refused the same way, and shown under the Date field rather than
    // in the posting sentences (the investment editor's way); Save's title lists it first.
    const dateIssue = postedDateIssue(postedAt);
    const saveBlockers = useMemo(
        () => (dateIssue === null ? validation : [dateIssue, ...validation]),
        [dateIssue, validation],
    );
    const saveBlocked = mergeFromHeaderId === null && saveBlockers.length > 0;

    // The primary button's label tracks what the save actually
    // does. A needs_review row is being Accepted; when the user
    // armed a merge candidate, the action becomes a Fold-into:
    // the editor row vanishes, the candidate stays as the
    // canonical surviving row (inverted-merge direction). Form
    // edits in the editor are moot when folding — the label
    // makes the direction explicit so users don't expect their
    // edits to apply.
    const isAccepting = mode.kind === 'edit' && mode.needsReview;
    const isMerging = mergeFromHeaderId !== null;
    const saveLabel = isMerging ? 'Fold into selected →'
        : isAccepting ? 'Accept'
            : (submitLabel ?? 'Save');
    // What Save reads while its own save is in flight. PendingLabel lays both
    // labels out from the first render, so Save never changes size.
    const savingLabel = isMerging ? 'Folding…'
        : isAccepting ? 'Accepting…'
            : (submittingLabel ?? 'Saving…');

    // The reasons a screen that lists them prints: none while a fold is armed, as the
    // investment editor does, since the fold replaces the edits they describe. Items keep
    // the posting each is about, so a tap on one can open that line.
    const reasonItems = useMemo(
        () => (isMerging ? [] : bankReasonItems({
            dateIssue,
            postings,
            issues,
            notes: notesIssueItems({ tags, tagBaseline, postings }),
        })),
        [isMerging, dateIssue, postings, issues, tags, tagBaseline],
    );
    const reasons = useMemo(
        () => (isMerging ? [] : saveBlockers),
        [isMerging, saveBlockers],
    );

    function buildSaveBody():
        | { kind: 'create'; body: CreateTransactionRequest }
        | { kind: 'patch'; body: PatchTransactionRequest }
        | null
    {
        // Inverted-merge direction: when a candidate is selected, the editor
        // row is about to become a loser — its content is moot. The body is
        // the merge alone, `{ mergeFromHeaderId }`, and the host's save sends
        // it to the merge route, not as a PATCH (bank-edit/save.ts). The
        // candidate stays untouched, so there's nothing to apply to the editor
        // row's payee / memo / postings / tags.
        //
        // FIRST, before the postings are read at all. The validation loop below
        // returns null on a posting with no counterparty, and `saveBlocked`
        // deliberately skips validation while merging — so placed after the
        // loop, folding a row with no counterparty would silently do nothing:
        // the button says "Fold into selected →" and is enabled, and the click
        // reaches a builder that bails before it sees the merge stamp. An
        // uncategorised imported row is exactly that shape.
        // `mode.kind === 'edit'` is the type narrowing this block needs ahead of
        // the create early-return; merging is an edit-only action anyway (the candidates query is gated on an edit
        // header), so it costs nothing to state it.
        if (mergeFromHeaderId !== null && mode.kind === 'edit') {
            // Merge stamp ONLY — no `approve`. Clearing needs_review on the loser
            // is the server's job (TransactionsRepository's merge branch), so
            // sending the flag would be a second mechanism for one invariant and
            // would imply a caller that omits it gets a different outcome. It does
            // not. Identical to the body the investment editor sends.
            return {
                kind: 'patch',
                body: {
                    mergeFromHeaderId,
                    ...(mergeFromVersion === undefined ? {} : { mergeFromVersion }),
                },
            };
        }

        // Postings carry shape only; every memo and tag travels in `notes`.
        // An amount the user changed is rounded at its currency's places, as its blur
        // would have (a save by Enter or a click leaves no blur behind it); one left as
        // it was seeded is sent as stored, so a stored figure finer than its currency
        // is kept (ADR-0114 D15). A posting between real accounts in different
        // currencies also sends the other account's own figure, signed opposite to
        // Amount; every other posting leaves the key out, so its body is as before
        // (ADR-0114 D13).
        const items: TransactionPosting[] = [];
        for (const p of postings) {
            const typed = Number(p.amount);
            if (p.counterpartyId === null || Number.isNaN(typed)) return null;
            const other = secondAmountToSend(p, sideOf(p));
            items.push({
                legId: p.legId,
                counterpartyAccountId: p.counterpartyId,
                amount: p.amount === p.seededAmount ? typed : roundToMinorUnits(typed, currencyOf(p)),
                ...(other !== null ? { counterpartyAmount: other } : {}),
            });
        }

        // Only what changed (see bank-edit/notesBody.ts). The side is the
        // register's account, which becomes the owner when this save splits a
        // one-split.
        const notes = buildNotes({
            side: mode.sourceAccountId,
            isNew: isCreate,
            memo: txnMemo,
            tags,
            postings,
            baseline: notesBaseline,
            collapsed,
            linesRebuilt: mode.kind === 'new' && mode.prefillIsStored === true,
        });

        if (mode.kind === 'new') {
            const body: CreateTransactionRequest = {
                postedAt: `${postedAt}T00:00:00.000Z`,
                // The tax date as entered: blank is "not entered", sent as null
                // and stored NULL, never the posted date. One helper on both
                // paths so create and patch cannot drift. A hidden field sends
                // none.
                transactedAt: taxDate ? taxDateToRequest(transactedAt) : null,
                payee: payee.trim().length === 0 ? null : payee.trim(),
                checkNumber:
                    checkNumber.trim().length === 0 ? null : checkNumber.trim(),
                sourceAccountId: mode.sourceAccountId,
                postings: items,
                notes,
            };
            return { kind: 'create', body };
        }

        const body: PatchTransactionRequest = {
            // Every header field, every save. Since mig 230 an explicit null
            // CLEARS the column, so an emptied payee / check box now actually
            // empties it — under the old override layer the server read the
            // null as "leave alone" and handed the old text back. Memo and tags
            // are the exception: `notes` carries only what changed.
            payee: payee.trim().length === 0 ? null : payee.trim(),
            checkNumber:
                checkNumber.trim().length === 0 ? null : checkNumber.trim(),
            postedAt: `${postedAt}T00:00:00.000Z`,
            // Sent on every save, like payee. The seed carries the entered value
            // (same-day included) or '', so an untouched save resends what is
            // stored, and an emptied field sends null, which clears it. A hidden
            // field leaves the key out, which leaves the stored value alone.
            ...(taxDate ? { transactedAt: taxDateToRequest(transactedAt) } : {}),
            postings: {
                sourceAccountId: mode.sourceAccountId,
                items,
            },
            notes,
            // Slice 2c.6 follow-up: saving a needs_review row IS
            // the Accept action — implicit approve flag clears the
            // flag in the same transaction. Non-flagged rows omit
            // the field so a no-op edit on an already-approved row
            // stays semantically idempotent.
            approve: mode.needsReview ? true : undefined,
        };
        return { kind: 'patch', body };
    }

    function save() {
        if (isSaving || saveBlocked) return;
        const built = buildSaveBody();
        if (built === null) return;
        if (built.kind === 'create') onSaveCreate?.(built.body);
        else onSavePatch?.(built.body);
    }

    // The one posting's second amount, while it has one (ADR-0114 D14). A split's
    // lines carry theirs in the splits grid.
    const onlySide = postings.length === 1 ? sideOf(postings[0]!) : null;
    // Told to the host by value, so a new side object for the same side tells nothing.
    const sideAccountId = onlySide?.accountId ?? null;
    const sideAccountName = onlySide?.accountName ?? '';
    const sideCurrency = onlySide?.currency ?? '';
    const sideDirection = onlySide?.direction ?? 'received';
    useEffect(() => {
        onSecondAmountSideChange?.(sideAccountId === null ? null : {
            accountId: sideAccountId,
            accountName: sideAccountName,
            currency: sideCurrency,
            direction: sideDirection,
        });
    }, [onSecondAmountSideChange, sideAccountId, sideAccountName, sideCurrency, sideDirection]);

    // What a merge candidate's card says. The candidate has no figure of its own, so each
    // carries the edited row's stored posting sum (ADR-0134 E4): none on a category's register.
    const mergeAmount = mergeCandidateAmount(
        mode.kind === 'edit' ? mode.postings : null,
        counterpartyKind === 'account',
    );
    const partsFor = (candidate: MergeCandidateDto, input: 'click' | 'tap' = 'click') =>
        bankMergeCandidateParts(candidate, accountPaths, mergeAmount, currency, input);
    const armed = mergeFromHeaderId === null
        ? undefined
        : (mergeCandidates.data ?? NO_CANDIDATES).find((c) => c.headerId === mergeFromHeaderId);
    const armedParts = armed === undefined ? null : partsFor(armed);

    const summaryFor = (muted: boolean): BankSummary => bankSummary({
        payee,
        postings,
        total: sourceTotal,
        counterpartyKind,
        pathOf: accountName,
        fold: armedParts,
        muted,
    });

    return {
        payee,
        txnMemo,
        checkNumber,
        postedAt,
        transactedAt,
        tags,
        postings,
        isCreate,
        setPayee,
        setTxnMemo,
        setCheckNumber,
        setPostedAt,
        setTransactedAt,
        setTags,
        patchPosting,
        addPosting,
        reorderPostings,
        movePosting,
        focusKey,
        setFocusKey,
        removePostingAndCollapse,

        tagBaseline,
        tagCeiling: tagCountCeiling(tagBaseline),
        lineTagCeiling: (p) => tagCountCeiling(p.tagBaseline),
        allTags: tagsQuery.data ?? NO_TAGS,

        inherited,
        inheritedFrom,
        memoInheriting,
        tagsInheriting,

        similarPayees: similarPayees.data ?? NO_SIMILAR,

        merge: {
            candidates: mergeCandidates.data ?? NO_CANDIDATES,
            armedHeaderId: mergeFromHeaderId,
            armedVersion: mergeFromVersion,
            // Inverted-merge direction: picking a candidate means "fold this
            // editor row INTO the candidate." The candidate is the surviving
            // canonical row — its data is preserved as-is. The editor's form
            // fields are moot once a candidate is selected (the row vanishes
            // on save). No pre-fill — that would silently overwrite the
            // candidate's content with a confused copy. Toggle behaviour
            // mirrors the old direction.
            toggle: (c) => {
                setMergeFromHeaderId(
                    mergeFromHeaderId === c.headerId ? null : c.headerId);
                setMergeFromVersion(mergeFromHeaderId === c.headerId ? undefined : c.version);
            },
            amount: mergeAmount,
            partsFor,
            armedParts,
        },

        counterpartyKind,
        counterparty,
        isEligibleCounterparty,
        currencyOf,
        sideOf,
        onlySide,
        frequent,
        sourceTotal,

        validation,
        issues,
        dateIssue,
        saveBlockers,
        saveBlocked,
        reasons,
        reasonItems,

        save,
        saveLabel,
        savingLabel,
        isMerging,
        isAccepting,
        submittingNow: submitting ?? isSaving,
        saveErrorText: saveError ? saveErrorWords(saveError, postings.map(sideOf)) : null,

        summary: summaryFor(false),
        summaryFor,
    };
}
