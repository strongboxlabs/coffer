import { useMemo, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import {
    createInvestmentTransaction,
    fetchFrequentCounterparties,
    fetchHoldings,
    fetchInvestmentMergeCandidates,
    fetchPayees,
    fetchSecurities,
    fetchSimilarPayees,
    fetchTags,
    mergeInvestmentTransaction,
    patchInvestmentTransaction,
} from '@/lib/api';
import { buildAccountPathMap } from '@/lib/accountPath';
import { useLayoutHold } from '@/lib/layoutMode';
import {
    normalizeMemo,
    tagCountAccepted,
    tagCountCeiling,
} from '@/lib/annotations/notes';
import { useMutation } from '@/lib/mutation';
import { invalidateHomeReads } from '@/lib/registerInvalidation';
import { secondAmountRequired, type SecondAmountSide } from '@/lib/secondAmount';
import type {
    AccountSummary,
    CreateInvestmentTransactionRequest,
    FrequentCounterpartiesResponse,
    InvestmentMergeCandidate,
    LedgerInvestmentAction,
    PatchInvestmentTransactionRequest,
    PayeeSuggestion,
    RegisterEntry,
    SecuritySummary,
    SimilarPayeeDto,
    TagDto,
} from '@/lib/types';

import { investmentEditLines } from '../../register/shell/transactionConflictLines';
import {
    versionedResult,
    type EditorConflict,
    type VersionedEntries,
} from '../../register/shell/useTransactionConflict';
import { investmentSaveErrorWords } from '../../saveErrorWords';
import { draftAsSent } from '../acceptGate';
import { draftDefaultsFor } from '../accountDefaults';
import { ACTION_LAYOUTS, transferAmountSide, type FieldKey } from '../actionLayout';
import { amountForAction } from '../hintToDraft';
import { inheritedAfterSave, type InvestmentInheritedNotes } from '../inheritedAfterSave';
import {
    foldSummary, investmentSummary, securityTickerOrName, type InvestmentSummary,
} from '../investmentSummary';
import { mergeCandidateParts } from '../mergeCandidateParts';
import { securityCreatePrefill } from '../securityCreatePrefill';
import {
    draftToCreateRequest,
    draftToPatchRequest,
    draftToStoredRequest,
    exceedsSharePlaces,
    sharePlacesSentence,
    tagLimitSentence,
    type InvestmentTxnDraft,
    type ValidationErrors,
} from '../validation';
import { useInvestmentTxnDraft } from './useInvestmentTxnDraft';

/**
 * The investment editor's logic, apart from any layout: everything the editor knows and
 * does, as one model a screen draws. The desktop editor (`InvestmentTxnRowEdit`) is one
 * such screen; another reads the same model, so the Shares / Price / Amount link, the
 * validation, the save and Accept, the merge fold, the conflict handling and the
 * post-save refreshes are written once.
 *
 * What stays with a screen: where the fields sit, their sizes, the keys that cancel and
 * save from a field, and the markup of the pickers. A screen drives saving through a real
 * button press (the pending contract, components/ui/pending.ts), never by calling `save`
 * from an input handler.
 *
 * The draft is seeded once, from `mode.initialDraft` when the hook mounts (hooks/
 * useInvestmentTxnDraft.ts): a host mounts the editor only after the rows its seed is
 * built from have settled.
 */

/**
 * The editor's modes. Three, via a discriminated `mode` prop:
 *
 *   * <c>'new'</c> — blank draft; Save POSTs to
 *     <c>/investment-transactions</c>.
 *   * <c>'edit'</c> — seeded from an existing header's legs (via
 *     <c>legsToDraft</c>); Save PATCHes the same header (ADR-0025
 *     wholesale replace).
 *   * <c>'fire'</c> — the host commits the request.
 *
 * Layout, validation, and per-field components are identical
 * across modes — only the save path differs.
 */
export type InvestmentTxnEditorMode =
    | {
          kind: 'new';
          /** Optional seed for the Duplicate flow: a draft copied from
           *  an existing row (built via <c>legsToDraft</c>), used to
           *  PRE-FILL the form. The save path is unchanged — a 'new'
           *  editor always POSTs a brand-new header (no headerId), so
           *  this only populates the fields. Omitted for a plain
           *  "+ New" open, which starts blank. Stable reference
           *  required (caller should useState / useMemo). */
          initialDraft?: InvestmentTxnDraft;
          /** Fires with the newly-created header id after a successful
           *  save. Parent typically navigates ?focus=<id> so the
           *  register re-seeds with the new row anchored. */
          onCreated: (headerId: string) => void;
      }
    | {
          kind: 'edit';
          /** Header being patched. */
          headerId: string;
          /** Seed draft built from the existing legs via
           *  <c>legsToDraft</c>. Stable reference required (caller
           *  should useMemo). */
          initialDraft: InvestmentTxnDraft;
          /** ADR-0031 Phase 3d.2: provider-mapping hint for the
           *  upgrade flow. Set when the row originated from a sync
           *  provider AND the classifier extracted a ticker from
           *  the description; the editor passes this back on PATCH
           *  so the server can record (providerKey, providerSecurityId)
           *  → security_id in <c>provider_security_mappings</c>.
           *  Null on rows without a recognizable ticker; ignored
           *  by the server when the resolved security_id is null. */
          providerSecurityHint?: { providerKey: string; providerSecurityId: string };
          /** TRUE when the row carries <c>needs_review</c> (feed-
           *  imported, not yet user-approved). The save button
           *  surfaces "Accept" instead of "Save" so the label
           *  matches what the action does: PATCH-to-investment-
           *  shape clears the flag alongside the row upgrade.
           *  Mirrors the bank editor's pattern. */
          needsReview?: boolean;
          /** What this brokerage shows while its own memo / tags are blank,
           *  as the row is stored, and where that comes from: the fields'
           *  placeholder and their "from X" caption while the draft keeps the
           *  leg it is on (inheritedAfterSave.ts). Null or omitted when
           *  nothing is inherited. */
          inherited?: InvestmentInheritedNotes | null;
          /** Fires after a successful PATCH. The parent swaps the
           *  saved header's rows in place for <c>entries</c> with
           *  <c>register.replaceHeaderEntries</c> (preserves scroll
           *  position + chronological order).
           *
           * @param entries every freshly-resolved entry the saved header has
           *   in the brokerage's register, in register order; empty when it
           *   no longer belongs in this register.
           * @param mergedIntoHeaderId set ONLY on a merge: the SURVIVOR's
           *   header id, where `entries` are the survivor's and the row
           *   being edited has just become the loser. The page needs both —
           *   the loser to remove and the survivor to place — and the entries
           *   alone cannot say which row to drop. Without this the page
           *   swapped the survivor's data onto the loser's row and left two
           *   entries sharing one header id.
           */
          onSaved: (
              entries: RegisterEntry[],
              mergedIntoHeaderId?: string | null,
              /** Use current on a conflict naming the merge's survivor: `entries` are that
               *  header's, to seat in its own slot; the edited row stays as loaded. */
              survivorHeaderId?: string,
          ) => void;
          /** Version checking on the save and merge (FU-100): the page's one conflict
           *  dialog, and the versions its window shows. */
          conflict: EditorConflict;
      }
    | {
          // Adjust-at-post (ADR-0049): reuse this editor to commit an EDITED
          // reminder occurrence. No internal mutation — the modal host owns the
          // fire request.
          kind: 'fire';
          /** Seed built via legsToDraft against a reminder template (occurrence
           *  post, or reminder EDIT). OMITTED for a from-scratch reminder CREATE
           *  — the draft then starts blank, like 'new'. Stable reference required
           *  (useMemo at the call site) when supplied. */
          initialDraft?: InvestmentTxnDraft;
          /** `initialDraft` is a stored template being edited (a reminder
           *  EDIT), not a copy: memo and tags are then sent only when they
           *  differ from it, and the tag limit measures growth from it.
           *  Omitted / false: a create, held to the limit from none, except that
           *  an occurrence (a seed with this omitted, never false) opens on its
           *  template's share count, which the post compares with (ADR-0120). */
          initialIsStored?: boolean;
          /** Commit handler — receives the create-shaped request; the host wraps
           *  it (FireInvestmentReminderRequest for /fire/investment, or
           *  Create/EditInvestmentReminderRequest for the reminder editor) and
           *  owns the POST/PATCH. No internal mutation. */
          onSubmit: (req: CreateInvestmentTransactionRequest) => void;
      };

/** What every screen of the editor takes, whatever its layout. */
export interface InvestmentTxnEditorProps {
    ledgerId: string;
    /** The user-visible brokerage account this txn belongs to. */
    brokerageAccountId: string;
    /** Every account in the ledger; field components filter
     * down per their needs (category-kind / bank-shape / etc.). */
    accounts: readonly AccountSummary[];
    /** The brokerage's currency, when the host's data carries it (a reminder
     *  occurrence's, a home entry's): a list without the brokerage, a deactivated
     *  one left out, cannot say it. Otherwise it is read from `accounts`, and
     *  until either knows it the editor prints no figure. */
    currency?: string;
    /** Whether `is_trade_commission` is on for this brokerage
     * (drives the fee field's contextual hint). */
    isTradeCommission: boolean;
    /** Optional left-aligned footer content (e.g. the reminders dialog's Skip
     *  action), rendered alongside Cancel / Save (ADR-0049). */
    footerLeading?: ReactNode;
    /** Override the primary button's label + busy label. The reminders
     *  occurrence dialog posts the occurrence, so it passes "Post" / "Posting…";
     *  defaults to "Save" / "Saving…" (the needs-review "Accept" label still
     *  takes precedence in edit mode). */
    submitLabel?: string;
    submittingLabel?: string;
    /** Whether the host's request in flight is this editor's own submit, so
     *  Save reads its busy label. A host whose other request also holds the
     *  editor (the reminders dialog's Skip) passes its submit's own pending
     *  state here, and Save reads its resting label while the other request is
     *  in flight. Defaults to `isSaving`; the editor's own save always counts. */
    submitting?: boolean;
    /**
     * Host-owned in-flight flag, for `mode.kind === 'fire'`.
     *
     * In that mode the HOST owns the request — the editor's own mutations never
     * run — so `mutation.isPending` is permanently false and every control stayed
     * live for the whole POST. `submittingLabel` was being passed and could never
     * appear, Cancel stayed clickable, and a second click on Post issued a second
     * POST: a duplicate transaction. The bank editor has always taken this prop.
     */
    isSaving?: boolean;
    onCancel: () => void;
    mode: InvestmentTxnEditorMode;
    /** Offer the Similar and Merge candidates strips (edit mode). Defaults to
     *  true. The home screen's Review turns them off for a row that is no
     *  longer awaiting review, which saves as a plain edit. */
    hints?: boolean;
    /** The Review editor's rounded-at-import note, "Rounded from <bank figure> as sent by
     *  the bank" (ADR-0114 D15): Amount's description, muted under it. Only the home
     *  screen's Review passes it. */
    amountNote?: string | null;
    /** Show the Tax date field. Defaults to true. The reminder series editor
     *  turns it off: a template carries no tax date, and an occurrence takes
     *  its own when it is posted. Off, a save sends no tax date. */
    taxDate?: boolean;
}

/** The share-places refusal's data, set while a typed count has more places than the security allows. */
export interface SharesPlacesLimit {
    ledgerId: string;
    securityId: string;
    securityName: string;
    allowed: number;
}

/** What a screen reads and calls. */
export interface InvestmentTxnEditor {
    // The draft and what is wrong with it.
    draft: InvestmentTxnDraft;
    /** The per-field validation sentences, keyed by field (shown under the fields). */
    errors: ValidationErrors;
    /**
     * The sentences that say why Save is blocked: the field sentences in validation order,
     * the second amount's, then the share-places limit's and the tag limit's (each of which
     * also has its message under its field). The desktop prints them in Save's hover title,
     * a phone in its footer. Empty while Save is available, or while a merge is armed
     * (which Save does regardless of the form).
     */
    reasons: string[];
    /** Whether Save is unavailable: the draft is invalid and no merge candidate is armed. */
    saveBlocked: boolean;
    action: LedgerInvestmentAction | null;
    /** The fields the picked action shows, in order; empty with no action. */
    fieldKeys: readonly FieldKey[];

    // Setters. Shares, Price and Amount are the linked ones (linkedFigures.ts): each also
    // moves the others as the action requires, in one update.
    pickAction: (next: LedgerInvestmentAction | null) => void;
    setPostedAt: (next: string) => void;
    setTransactedAt: (next: string) => void;
    setCheckNumber: (next: string) => void;
    setPayee: (next: string) => void;
    setMemo: (next: string) => void;
    setTags: (next: readonly string[]) => void;
    setSecurityId: (next: string | null) => void;
    setShares: (next: number | null) => void;
    setPrice: (next: number | null) => void;
    setAmount: (next: number | null) => void;
    setCategoryAccountId: (next: string | null) => void;
    setTransferAccountId: (next: string | null) => void;
    setTransferAmount: (magnitude: number | null, fixed: boolean) => void;
    setFeeAccountId: (next: string | null) => void;
    setFeeAmount: (next: number | null) => void;

    // Similar payees (recall).
    recallSuggestions: readonly SimilarPayeeDto[];
    /** Whether a suggestion's counterparty half can be taken (the action has a category slot, and it is not a Holdings sub-account). */
    canApplyCounterparty: (counterpartyAccountId: string) => boolean;
    /** Takes a suggestion: its payee, and its counterparty as the category where that applies. */
    applyRecalled: (suggestion: SimilarPayeeDto) => void;

    // What the fields read.
    /** The draft's brokerage, the one the save sends (a transfer's source). */
    brokerageId: string;
    /** The header being edited, in edit mode. */
    editHeaderId: string | null;
    currency: string | null;
    accounts: readonly AccountSummary[];
    accountPaths: Map<string, string>;
    securities: readonly SecuritySummary[];
    /** The securities this brokerage holds, which the picker lists first. */
    holdingsSecurityIds: ReadonlySet<string>;
    frequent: FrequentCounterpartiesResponse | null;
    payees: readonly PayeeSuggestion[];
    allTags: readonly TagDto[];
    /** A transfer of shares opened from its destination: its source's name. Null otherwise. */
    transferFrom: string | null;
    /** The second amount's account, while it shows (ADR-0114 D14). */
    transferSide: SecondAmountSide | null;
    transferAmountError: string | null;
    /** Set while the typed share count has more places than the security allows. */
    sharesPlacesLimit: SharesPlacesLimit | null;
    tagsWithinLimit: boolean;
    /** The most tags the set may hold: the limit, measured from what is stored. */
    tagCeiling: number;
    /** What memo and tags inherit, and where from, while the draft keeps the leg they are on. */
    notes: {
        inherited: InvestmentInheritedNotes | null;
        inheritedFrom: string | null;
        memoInheriting: boolean;
        tagsInheriting: boolean;
    };

    // Merge: fold the edited row into a settled candidate.
    merge: {
        candidates: readonly InvestmentMergeCandidate[];
        /** The armed candidate's header id; null = no merge. */
        armedHeaderId: string | null;
        /** Arms a candidate, or clears it when it is the armed one. */
        toggle: (candidate: InvestmentMergeCandidate) => void;
    };

    // Add security, opened from the security picker.
    createSecurity: {
        isOpen: boolean;
        /** What "Add security" opens with, from the text typed in the picker; null while closed. */
        prefill: ReturnType<typeof securityCreatePrefill> | null;
        open: (query: string) => void;
        close: () => void;
        /** The new security is made: closes, refreshes the catalogue and selects it. */
        created: (securityId: string) => void;
    };

    // Saving.
    /** Runs the save (the merge fold when one is armed). Call it from the Save button's press. */
    save: () => void;
    /** Save's label at rest, and while its own save is in flight. */
    saveLabel: string;
    savingLabel: string;
    isMerging: boolean;
    isAccepting: boolean;
    /** Any request of the editor in flight (its own, or the host's): fields refuse input, buttons are pending. */
    pending: boolean;
    /** Whether Save shows its busy label: its own save, or the host's submit. */
    submittingNow: boolean;
    /** The refusal of the last save, until a later save's result replaces or clears it. */
    saveError: string | null;

    /** The footer's one-line summary: the fold line while a merge is armed; null with no action. */
    summary: InvestmentSummary | null;
    /** The same with what a transfer of shares carries (the lot plan's basis, once known). */
    summaryFor: (basisCarried: number | null) => InvestmentSummary | null;
}

export function useInvestmentTxnEditor({
    ledgerId,
    brokerageAccountId,
    accounts,
    currency: hostCurrency,
    submitLabel,
    submittingLabel,
    submitting,
    isSaving,
    mode,
    hints = true,
    taxDate = true,
}: InvestmentTxnEditorProps): InvestmentTxnEditor {
    const queryClient = useQueryClient();
    // The layout holds still while an editor is open: a window change would swap the page
    // under it and drop the draft.
    useLayoutHold();
    const draftHook = useInvestmentTxnDraft({
        brokerageAccountId,
        // Both modes can seed the draft: 'edit' always inverts the
        // existing header's legs; 'new' optionally pre-fills from a
        // Duplicate source (undefined for a plain "+ New", which starts
        // blank). `initialDraft` lives on both arms, so this reads it
        // without narrowing on `kind`.
        initial: mode.initialDraft,
        // The account's default dividend and fee categories start a NEW transaction
        // only (FU-055): an edit, and a reminder's occurrence, keep what they hold.
        defaults: mode.kind === 'new' ? draftDefaultsFor(accounts, brokerageAccountId) : null,
    });
    const {
        draft, errors, isValid: isDraftValid,
        setAction, setPostedAt, setTransactedAt, setPayee, setMemo, setCheckNumber,
        setTags,
        setSecurityId, editLinked,
        // Whether the share count held was worked out from the amount and price, and
        // whether the Amount was worked out from shares × price (linkedFigures.ts).
        sharesDerived,
        setCategoryAccountId, setTransferAccountId, setTransferAmount,
        setFeeAccountId, setFeeAmount,
    } = draftHook;

    // The brokerage the transaction is on, as the save sends it: the draft's. The
    // register's account (the prop) is where the editor was opened, which a save
    // names only as the register to answer its entries for (?account_id=). They
    // differ on a transfer of shares opened from its destination's register: its
    // draft is oriented source to destination whichever side opened it
    // (legsToDraft), so the lot preview, the holdings ordering, the frequent
    // counterparties, the destination picker's exclusion and the currency are the
    // source's (ADR-0119 D14). On every other row the two are the same account.
    const draftBrokerageId = draft.brokerageAccountId ?? brokerageAccountId;
    const openedElsewhere = draftBrokerageId !== brokerageAccountId;

    // What the editor opened with. An edit sends memo and tags only when they
    // differ from it, so an untouched save writes neither.
    const [opened] = useState(() => ({
        memo: mode.initialDraft?.memo ?? '',
        tags: mode.initialDraft?.tags ?? [],
    }));
    // The money figures the editor opened with: a save rounds a figure the user changed
    // at the brokerage currency's places, as its blur would have (a save by Enter
    // leaves no blur behind it), and sends one left as it opened as stored, so a stored
    // figure finer than its currency is kept (ADR-0114 D15).
    const [openedMoney] = useState(() => ({
        amount: mode.initialDraft?.amount ?? null,
        feeAmount: mode.initialDraft?.feeAmount ?? null,
        transferAmount: mode.initialDraft?.transferAmount ?? null,
    }));
    // The share count the editor opened with, and whether the count now held was
    // worked out from the amount and price rather than typed.
    const [openedShares] = useState(() => mode.initialDraft?.shares ?? null);
    const [openedSecurityId] = useState(() => mode.initialDraft?.securityId ?? null);
    // The tag limit measures growth from what is stored. A create stores
    // nothing yet, so it is held to the limit itself; so is a host's create
    // (a reminder or an occurrence), unless it edits a stored template.
    const isCreate = mode.kind === 'new' || (mode.kind === 'fire' && mode.initialIsStored !== true);
    const tagBaseline = isCreate ? 0 : opened.tags.length;
    const tagsWithinLimit = tagCountAccepted(tagBaseline, draft.tags.length);

    // Securities are needed for the SecurityField picker.
    // Pre-fetched once per ledger; React Query caches.
    const securitiesQuery = useQuery({
        queryKey: ['securities', ledgerId],
        queryFn: () => fetchSecurities(ledgerId),
        staleTime: 60_000,
        // The share-places message links to the security's page in another tab, where
        // its setting is raised: coming back re-reads it, however recent the last read.
        refetchOnWindowFocus: 'always',
    });

    // Holdings for the brokerage account being edited — drives the
    // "holdings-first" ordering in the security picker. The 95%
    // case is "Buy more of what's held here", so those bubble up.
    // Held today (the portfolio card's positions, migration 259: nothing the
    // register shows as Scheduled): a security held only through a
    // future-dated buy is not bubbled up, one sold only by a future-dated
    // sale still is. Ordering only.
    const holdingsQuery = useQuery({
        queryKey: ['holdings', ledgerId, draftBrokerageId],
        queryFn: () => fetchHoldings(ledgerId, draftBrokerageId),
        staleTime: 60_000,
    });
    const holdingsSecurityIds = useMemo(
        () => new Set(
            holdingsQuery.data?.positions.map((p) => p.securityId) ?? [],
        ),
        [holdingsQuery.data],
    );

    // ADR-0043: the brokerage's most-used counterparty accounts +
    // categories, pinned to the top of the Category / Transfer / Fee
    // pickers. One query per editor open, shared across the fields.
    const frequentQuery = useQuery({
        queryKey: ['frequent-counterparties', ledgerId, draftBrokerageId],
        queryFn: () => fetchFrequentCounterparties(ledgerId, draftBrokerageId),
        staleTime: 60_000,
    });

    // Merge candidates: settled rows the edited (fresh,
    // needs_review) row could fold into. Edit-mode only; an empty result
    // hides the panel (the matching predicate decides). Mirrors the bank
    // editor's merge-candidates query.
    const editHeaderId = mode.kind === 'edit' ? mode.headerId : null;
    // Neither strip when the host turns the hints off (`hints`).
    const mergeHeaderId = hints ? editHeaderId : null;
    const mergeCandidatesQuery = useQuery({
        queryKey: ['investment-merge-candidates', ledgerId, mergeHeaderId],
        queryFn: () => fetchInvestmentMergeCandidates(ledgerId, mergeHeaderId!),
        enabled: mergeHeaderId !== null,
        staleTime: Infinity,
    });
    // The ledger's payee vocabulary, for the Payee typeahead. Same query key
    // and staleTime as the bank editor's, so the two share one cache entry
    // rather than each holding their own copy of the same list.
    const payeesQuery = useQuery({
        queryKey: ['payees', ledgerId],
        queryFn: () => fetchPayees(ledgerId),
        staleTime: 30_000,
    });

    // The ledger's tag dictionary, for the TagSelect list. Same query
    // key as the bank editor's, so both editors share one cache entry and a tag
    // created from either surface autocompletes in the other without a refetch.
    const tagsQuery = useQuery({
        queryKey: ['tags', ledgerId],
        queryFn: () => fetchTags(ledgerId),
        staleTime: 30_000,
    });

    // Similar-payees recall (slice 2c.6c), the same endpoint and the same query
    // key the bank editor uses — so opening a row in either editor warms the
    // other's cache and the two can never disagree about what was recalled.
    //
    // The endpoint never needed a change for this: a feed row lands BANK-shape
    // whatever account it is bound for — two legs, (real account,
    // Uncategorized), with the investment detail parked in the ingest_*
    // carriers until someone classifies it — so its anchor resolves here
    // exactly as it does on a checking account. This editor simply never
    // asked, and a dividend categorised the same way every quarter had to be
    // categorised by hand every quarter.
    const recallHeaderId = hints && mode.kind === 'edit' ? mode.headerId : null;
    const similarPayeesQuery = useQuery({
        queryKey: ['similar-payees', ledgerId, recallHeaderId],
        queryFn: () => fetchSimilarPayees(ledgerId, recallHeaderId!),
        enabled: recallHeaderId !== null,
        staleTime: Infinity, // static list; no refetch while the editor is open
    });

    // Account-id -> full slash path, so a recalled counterparty reads as its
    // parent->child chain rather than a bare leaf name. Built from the account
    // list the editor already takes, rather than adding a prop the call
    // sites would all have to thread through.
    const accountPaths = useMemo(() => buildAccountPathMap(accounts), [accounts]);
    // The brokerage's currency, the one every amount in this editor is in: the
    // host's, else the account list's. Null while neither has it (the list still
    // loading, or without the brokerage): no figure is printed until it is known.
    // The host's currency is the register account's, so it stands only while that
    // is the draft's brokerage.
    const currency = (openedElsewhere ? undefined : hostCurrency)
        ?? accounts.find((a) => a.id === draftBrokerageId)?.currencyCode
        ?? null;
    // A transfer of shares opened from its destination's register names its source,
    // read-only beside "Transfer shares to": the picker holds the destination, which
    // is the register's own account.
    const transferFrom = draft.action === 'transfer_shares' && openedElsewhere
        ? accountPaths.get(draftBrokerageId)
            ?? accounts.find((a) => a.id === draftBrokerageId)?.name
            ?? 'another account'
        : null;

    // The second amount, the transfer account's own figure, while that account is a real
    // account in another currency (ADR-0114 D13, D14). Required and nonzero then; a stored
    // pair left exactly as it opened is not re-judged, as the server checks only what a
    // write changes. A create stores nothing to compare with, so a copied zero pair (a
    // Duplicate, or Post on a reminder) is judged as the server judges it.
    const transferSide: SecondAmountSide | null = transferAmountSide({
        action: draft.action,
        transferAccountId: draft.transferAccountId,
        amount: draft.amount,
        accounts,
        currency,
        accountName: (id) => accountPaths.get(id) ?? accounts.find((a) => a.id === id)?.name ?? id,
    });
    const transferAmountUntouched = !isCreate
        && draft.transferAmount === openedMoney.transferAmount
        && draft.amount === openedMoney.amount;
    const transferAmountError = transferSide !== null
        && (draft.transferAmount == null || (draft.transferAmount === 0 && !transferAmountUntouched))
        ? secondAmountRequired(transferSide)
        : null;
    // A typed share count is limited to the security's share decimals; a count the
    // editor derived (amount ÷ price) is not, and a stored count left exactly as it
    // opened is not re-judged, as the server checks only what a write changes. A
    // create stores nothing to compare with, so a copied count is judged as typed.
    const sharesSecurity = draft.securityId
        ? securitiesQuery.data?.find((s) => s.id === draft.securityId)
        : undefined;
    // A reminder occurrence (a fire with a seed and no initialIsStored) opens on its
    // template's count, which the server compares the posted count with. The count is
    // unchanged only on the security it was stored on: another security's limit applies
    // to it (ADR-0120).
    const sharesBaseline = !isCreate
        || (mode.kind === 'fire' && mode.initialDraft !== undefined && mode.initialIsStored === undefined);
    const sharesUntouched = sharesBaseline
        && draft.shares === openedShares
        && draft.securityId === openedSecurityId;
    const sharesPlacesLimit: SharesPlacesLimit | null = sharesSecurity !== undefined
        && draft.action !== null
        && ACTION_LAYOUTS[draft.action].includes('shares')
        && !sharesDerived
        && !sharesUntouched
        && exceedsSharePlaces(draft.shares, sharesSecurity.shareDecimals)
        ? {
            ledgerId,
            securityId: sharesSecurity.id,
            securityName: sharesSecurity.name,
            allowed: sharesSecurity.shareDecimals,
        }
        : null;
    const allErrors = transferAmountError === null ? errors : { ...errors, transferAmount: transferAmountError };
    const isValid = isDraftValid && tagsWithinLimit && transferAmountError === null
        && sharesPlacesLimit === null;

    // The inheritance hint: a one-posting row on this brokerage whose memo or
    // tags are the other side's shows them as the fields' placeholder, while
    // the draft still saves them as the other side's: one posting across from
    // the account they are on (inheritedAfterSave.ts).
    const inherited = mode.kind === 'edit' ? inheritedAfterSave(mode.inherited ?? null, draft) : null;
    const inheritedFrom = inherited?.fromAccountId
        ? accountPaths.get(inherited.fromAccountId)
            ?? accounts.find((a) => a.id === inherited.fromAccountId)?.name
            ?? null
        : null;
    // Emptying a field is the way back to the other side's value: the field
    // then inherits again, and says so.
    const memoInheriting = inherited !== null
        && inherited.memo !== null
        && normalizeMemo(draft.memo) === null;
    const tagsInheriting = inherited !== null
        && inherited.tags.length > 0
        && draft.tags.length === 0;

    // Armed merge target — set when the user picks a merge candidate, sent on
    // save to the merge route (POST …/merge), never as a PATCH. Null = no merge.
    // The pick is a toggle; the candidate survives as it was entered, so nothing
    // is copied into the form.
    const [mergeFromHeaderId, setMergeFromHeaderId] = useState<string | null>(null);
    // The armed candidate's version (FU-100): the merge names it beside the edited row's.
    const [mergeFromVersion, setMergeFromVersion] = useState<number | undefined>(undefined);

    const [saveError, setSaveError] = useState<string | null>(null);
    // "+ Create new security" inline flow: state lives here so it survives the
    // fields re-mounting. The query the user typed pre-fills the dialog's Ticker
    // (1-5 letters) or Name; on creation the dialog returns the new id and we
    // select it.
    const [createDialog, setCreateDialog] =
        useState<{ open: false } | { open: true; query: string }>({ open: false });

    // Shared post-save invalidation: the TanStack-Query-backed
    // surfaces (accounts / holdings / securities) re-fetch; the
    // register isn't a TanStack query so the parent's onCreated /
    // onSaved handler is responsible for refreshing it.
    function invalidateAfterSave() {
        queryClient.invalidateQueries({ queryKey: ['accounts', ledgerId] });
        // The home screen reads what this save moved (lib/registerInvalidation).
        invalidateHomeReads(queryClient, ledgerId);
        // The payee vocabulary is per-LEDGER, not per-register, so a payee first
        // used on a brokerage row belongs in it. Only the bank register was
        // invalidating this key, so the effect was one-directional and easy to
        // miss: a bank save refreshed the list for every editor, an investment
        // save refreshed it for none — the new name stayed absent from every
        // typeahead until the cache expired or the page reloaded.
        queryClient.invalidateQueries({ queryKey: ['payees', ledgerId] });
        queryClient.invalidateQueries({ queryKey: ['holdings'] });
        queryClient.invalidateQueries({ queryKey: ['securities', ledgerId] });
        // Lots may have changed for sell-side actions; invalidate
        // any cached open-lots queries so the next editor open
        // re-fetches.
        queryClient.invalidateQueries({ queryKey: ['open-lots', ledgerId] });
        // Merge candidates are cached with staleTime: Infinity, so nothing else
        // refetches them, and a candidate that has since been merged or accepted
        // would stay on offer until a reload. The bank register invalidates this
        // on every save too. One line here rather than two, because both mutations
        // funnel through this hook.
        queryClient.invalidateQueries({ queryKey: ['investment-merge-candidates', ledgerId] });
        // Recall shares its key with the bank editor and is cached with
        // staleTime: Infinity too. An accepted row is a new (payee, category)
        // datapoint, and the bank register refreshes the family on every save;
        // an investment save refreshed none of it, so a recall stayed stale in
        // both editors until a reload.
        queryClient.invalidateQueries({ queryKey: ['similar-payees', ledgerId] });
        // This editor SEEDS its draft from the ['header-legs', headerId]
        // cache (fetchHeaderLegs — the full cross-account leg set that
        // legsToDraft needs but the windowed register row doesn't carry),
        // and useInvestmentTxnDraft captures `initial` ONCE. A save
        // wholesale-replaces this header's legs (ADR-0025), so that seed is
        // now stale — drop it in the same post-save hook that refreshes the
        // editor's other dependent caches, so the next open re-fetches the
        // saved legs. Without this, reopening the just-saved row re-seeds
        // from the pre-save legs and shows the OLD value (e.g. the amount on
        // a misc txn), which no background refetch can correct (capture-once).
        // Edit mode only: a create has no prior header-legs entry.
        if (mode.kind === 'edit') {
            queryClient.removeQueries({
                queryKey: ['header-legs', ledgerId, mode.headerId],
            });
        }
    }

    const createMutation = useMutation({
        mutationFn: (body: CreateInvestmentTransactionRequest) =>
            createInvestmentTransaction(ledgerId, body),
        onSuccess: (response) => {
            setSaveError(null);
            invalidateAfterSave();
            if (mode.kind === 'new') mode.onCreated(response.headerId);
        },
        onError: (err) => {
            setSaveError(investmentSaveErrorWords(err, transferSide));
        },
    });

    const patchMutation = useMutation({
        mutationFn: async (body: PatchInvestmentTransactionRequest): Promise<VersionedEntries> => {
            if (mode.kind !== 'edit') {
                throw new Error('patchMutation in non-edit mode');
            }
            const headerId = mode.headerId;
            const conflict = mode.conflict;
            // The version the window shows for the row (FU-100), and for a merge the
            // survivor's too, when its chip did not carry one.
            const version = conflict.versionOf(headerId);
            const { mergeFromVersion: armedVersion, ...patch } = body;
            const fromVersion = armedVersion
                ?? (body.mergeFromHeaderId ? conflict.windowVersionOf(body.mergeFromHeaderId) : undefined);
            // A merge is a command with its own route — see bank-edit/save.ts
            // for the same dispatch. save sends a merge-only body, so the field's
            // presence is the signal; the PATCH contract no longer accepts it.
            if (body.mergeFromHeaderId && fromVersion === undefined) {
                throw new Error('A merge names the survivor\'s version, and this one has none.');
            }
            const send = (v: number, fv?: number) =>
                body.mergeFromHeaderId
                    ? mergeInvestmentTransaction(
                          ledgerId, headerId, body.mergeFromHeaderId, brokerageAccountId,
                          { version: v, fromVersion: fv ?? fromVersion! })
                    : patchInvestmentTransaction(
                          ledgerId, headerId, { ...patch, version: v }, brokerageAccountId);
            return versionedResult(await conflict.guard({
                version,
                action: body.mergeFromHeaderId ? 'merge' : 'save',
                merge: body.mergeFromHeaderId && fromVersion !== undefined
                    ? { survivorId: body.mergeFromHeaderId, fromVersion }
                    : undefined,
                send,
                lines: (current) => investmentEditLines(patch, current, conflict.labels),
            }));
        },
        onSuccess: (saved, body) => {
            setSaveError(null);
            invalidateAfterSave();
            // The merge target rides along: on a merge the edited row is the
            // LOSER and `entries` are the survivor's, which the page cannot
            // work out from the entries by themselves. Use current (FU-100) answers
            // the edited header's own entries, so nothing merged and nothing rides along.
            if (mode.kind === 'edit') {
                mode.onSaved(
                    saved.entries,
                    saved.discarded ? null : body.mergeFromHeaderId ?? null,
                    saved.discarded && saved.survivor === true ? saved.headerId : undefined,
                );
            }
        },
        onError: (err) => {
            setSaveError(investmentSaveErrorWords(err, transferSide));
        },
    });

    function save() {
        // Merge fold (mirrors bank): when a candidate is armed the editor's
        // fields are moot — send the merge alone, which the save mutation
        // routes to POST …/merge, and skip the validity gate. The edited row
        // becomes the loser; the candidate survives.
        // A save error stays shown until this save's result replaces or clears
        // it (onSuccess, onError), never at the press (ADR-0023 §L).
        if (mode.kind === 'edit' && mergeFromHeaderId !== null) {
            patchMutation.mutate({
                mergeFromHeaderId,
                ...(mergeFromVersion === undefined ? {} : { mergeFromVersion }),
            });
            return;
        }
        if (!isValid || !draft.action) return;
        // The draft as a save sends it, and the transfer account's own leg, signed, on a
        // transfer between currencies; left out of the body otherwise (ADR-0114 D13).
        // One function, shared with Accept from a row menu or the bulk bar (acceptGate.ts).
        const { sent, transferAmount } = draftAsSent({
            draft, openedMoney, currency, transferSide, sharesDerived, taxDate,
        });
        try {
            if (mode.kind === 'new') {
                createMutation.mutate(draftToCreateRequest(sent, transferAmount));
            } else if (mode.kind === 'fire') {
                // Adjust-at-post: hand the create-shaped request to the modal
                // host (which POSTs the fire endpoint); no internal mutation.
                // A stored template carries only the memo and tags that changed.
                mode.onSubmit(mode.initialIsStored === true
                    ? draftToStoredRequest(sent, opened, transferAmount)
                    : draftToCreateRequest(sent, transferAmount));
            } else {
                // ADR-0031 Phase 3d.2: when this edit started from a
                // sync hint AND the user resolved a security, pass
                // the provider hint back so the server records the
                // (ticker → security) mapping for future syncs.
                // Server ignores the hint when SecurityId isn't set
                // on the request, so this is safe to pass through
                // even on actions that don't need a security.
                const body = draftToPatchRequest(sent, opened, transferAmount);
                // Saving a needs-review row IS the Accept action, so the flag
                // rides along and the row is accepted in the same transaction
                // as the edit. The server does not infer it: clearing needs_review
                // on every successful PATCH would make every other client accept
                // whatever it touches, and nobody could correct an imported row
                // and leave it queued. An
                // already-accepted row omits the field, so a no-op re-save
                // stays semantically idempotent — same shape as the bank editor.
                if (mode.needsReview === true) {
                    body.approve = true;
                }
                if (mode.providerSecurityHint && sent.securityId !== null) {
                    body.providerSecurityHint = mode.providerSecurityHint;
                }
                patchMutation.mutate(body);
            }
        } catch (e) {
            setSaveError(e instanceof Error ? e.message : 'Save failed.');
        }
    }

    const mutation = mode.kind === 'new' ? createMutation : patchMutation;

    // Save's label at rest, and while its own save is in flight. PendingLabel
    // lays both out from the first render, so Save never changes size.
    const isMerging = mergeFromHeaderId !== null;
    const isAccepting = mode.kind === 'edit' && mode.needsReview === true;
    const saveLabel = isMerging ? 'Fold into selected →'
        : isAccepting ? 'Accept' : (submitLabel ?? 'Save');
    const savingLabel = isMerging ? 'Folding…'
        : isAccepting ? 'Accepting…' : (submittingLabel ?? 'Saving…');

    const action = draft.action;
    const fieldKeys = action ? ACTION_LAYOUTS[action] : [];
    // Recall is offered on EVERY action. It was gated to actions with a
    // category slot, on the reasoning that a suggestion is one (payee,
    // counterparty) pair and there is nowhere to put the counterparty half of
    // one on a buy or a sell. That threw away the half that matters: the payee
    // is the repeated thing, and on a brokerage the row carrying the name the
    // user curated is very often a buy.
    const recallSuggestions = similarPayeesQuery.data ?? [];

    // The Holdings sub-accounts in this ledger. A prior settled buy's
    // counterparty IS one (ADR-0019) — structural, not a category, and offered
    // by no picker — so its half of the pair cannot be applied.
    const holdingsAccountIds = useMemo(
        () => new Set(
            accounts
                .map((a) => a.holdingsAccountId)
                .filter((id): id is string => id !== null),
        ),
        [accounts],
    );

    // Whether a suggestion's counterparty half can be taken: the action must
    // have a category slot to put it in, and it must be something that slot
    // accepts.
    const canApplyCounterparty = (counterpartyAccountId: string) =>
        fieldKeys.includes('category')
        && !holdingsAccountIds.has(counterpartyAccountId);
    // The host's flag counts too — in 'fire' mode it is the only one that can
    // ever be true. While a save is pending the fields are disabled, and the
    // buttons are pending: they keep focus and refuse to act (pending.ts).
    const pending = mutation.isPending || isSaving === true;

    const saveBlocked = mergeFromHeaderId === null && !isValid;
    // Why Save is blocked: the field sentences in validation order, the second amount's,
    // then the two that have their own place under their fields and block Save as much as
    // those do, the share places and the tag limit. One list, which Save's title and a
    // phone footer both print.
    const reasons = saveBlocked
        ? [
            ...Object.values(allErrors).filter((e): e is string => Boolean(e)),
            ...(sharesPlacesLimit !== null
                ? [sharePlacesSentence(sharesPlacesLimit.securityName, sharesPlacesLimit.allowed)]
                : []),
            ...(tagsWithinLimit ? [] : [tagLimitSentence()]),
        ]
        : [];

    const securities = securitiesQuery.data ?? [];
    const armedCandidate = mergeFromHeaderId === null
        ? undefined
        : (mergeCandidatesQuery.data ?? []).find((c) => c.headerId === mergeFromHeaderId);
    const summaryFor = (basisCarried: number | null): InvestmentSummary | null => {
        if (armedCandidate !== undefined && currency !== null) {
            return foldSummary(mergeCandidateParts(armedCandidate, accountPaths, currency));
        }
        return investmentSummary(draft, {
            currency,
            securityLabel: (id) => {
                const security = securities.find((s) => s.id === id);
                return security ? securityTickerOrName(security) : null;
            },
            accountPath: (id) => accountPaths.get(id) ?? accounts.find((a) => a.id === id)?.name ?? null,
            transferSide,
            basisCarried,
        });
    };

    return {
        draft,
        errors,
        reasons,
        saveBlocked,
        action,
        fieldKeys,

        pickAction: (next) => {
            setAction(next);
            // Re-derive Amount sign per the new action's
            // convention so a sync-imported row pre-fills
            // the editable field on action pick. abs-using
            // actions normalize draft.amount; signed-using
            // actions leave it as-is (the user edits sign
            // explicitly for dividend_cash / transfer).
            if (draft.amount !== null) {
                draftHook.setAmount(amountForAction(draft.amount, next));
            }
        },
        setPostedAt,
        setTransactedAt,
        setCheckNumber,
        setPayee,
        setMemo,
        setTags,
        setSecurityId,
        // The Shares / Price / Amount link, one rule for every layout
        // (linkedFigures.ts, ADR-0073 D2). Offered once an action is picked.
        setShares: (next) => {
            if (action !== null) editLinked('shares', next, { action, currency });
        },
        setPrice: (next) => {
            if (action !== null) editLinked('price', next, { action, currency });
        },
        setAmount: (next) => {
            if (action !== null) editLinked('amount', next, { action, currency });
        },
        setCategoryAccountId,
        setTransferAccountId,
        setTransferAmount,
        setFeeAccountId,
        setFeeAmount,

        recallSuggestions,
        canApplyCounterparty,
        applyRecalled: (s) => {
            setPayee(s.payee);
            if (canApplyCounterparty(s.counterpartyAccountId)) {
                setCategoryAccountId(s.counterpartyAccountId);
            }
        },

        brokerageId: draftBrokerageId,
        editHeaderId,
        currency,
        accounts,
        accountPaths,
        securities,
        holdingsSecurityIds,
        frequent: frequentQuery.data ?? null,
        payees: payeesQuery.data ?? [],
        allTags: tagsQuery.data ?? [],
        transferFrom,
        transferSide,
        transferAmountError,
        sharesPlacesLimit,
        tagsWithinLimit,
        tagCeiling: tagCountCeiling(tagBaseline),
        notes: { inherited, inheritedFrom, memoInheriting, tagsInheriting },

        merge: {
            candidates: mergeCandidatesQuery.data ?? [],
            armedHeaderId: mergeFromHeaderId,
            toggle: (c) => {
                setMergeFromHeaderId((cur) => (cur === c.headerId ? null : c.headerId));
                setMergeFromVersion(mergeFromHeaderId === c.headerId ? undefined : c.version);
            },
        },

        createSecurity: {
            isOpen: createDialog.open,
            prefill: createDialog.open ? securityCreatePrefill(createDialog.query) : null,
            open: (query) => setCreateDialog({ open: true, query }),
            close: () => setCreateDialog({ open: false }),
            created: (newId) => {
                setCreateDialog({ open: false });
                // Refetch the catalog so the picker sees the
                // new row; once it lands we select it.
                queryClient.invalidateQueries({
                    queryKey: ['securities', ledgerId],
                });
                setSecurityId(newId);
            },
        },

        save,
        saveLabel,
        savingLabel,
        isMerging,
        isAccepting,
        pending,
        submittingNow: mutation.isPending || (submitting ?? isSaving === true),
        saveError,

        summary: summaryFor(null),
        summaryFor,
    };
}
