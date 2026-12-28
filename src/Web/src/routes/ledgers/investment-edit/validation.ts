import type {
    CreateInvestmentTransactionRequest,
    LedgerInvestmentAction,
    PatchInvestmentTransactionRequest,
} from '@/lib/types';
import { normalizeMemo, sameTagSet, TAG_LIMIT } from '@/lib/annotations/notes';
import { seedTaxDate, taxDateToRequest } from '@/lib/taxDate';
import { fromNumber, placesOf } from '@/lib/decimal';
import { postedDateIssue } from '../bank-edit/validation';
import { ACTION_LAYOUTS, SHARES_SIGN_RULE, type FieldKey } from './actionLayout';

/**
 * Editor draft — what the form holds in flight before save. All
 * fields are optional / nullable here even when ADR-0029's matrix
 * requires them, because the user types them in over time. The
 * validation function below mirrors the server's matrix-driven
 * required-field check, so the client can disable save + show
 * per-field errors before the round-trip.
 */
export interface InvestmentTxnDraft {
    brokerageAccountId: string | null;
    postedAt: string;                   // ISO-8601 date input (yyyy-mm-dd)
    /**
     * Tax date as a date-input value: the entered one, or '' for "not
     * entered", which the payload builders send as null. Same rule the bank
     * editor follows (lib/taxDate.ts), so there is ONE rule across both.
     */
    transactedAt: string;
    action: LedgerInvestmentAction | null;
    payee: string;
    memo: string;
    checkNumber: string;
    securityId: string | null;
    shares: number | null;
    /**
     * True while the count is one the editor worked out (amount ÷ price), not one
     * typed: the save tells the server so, which then does not limit it to the
     * security's share decimals. Absent: typed.
     */
    sharesDerived?: boolean;
    price: number | null;
    amount: number | null;
    categoryAccountId: string | null;
    transferAccountId: string | null;
    /**
     * The second amount's magnitude: the transfer account's own figure on an Xfr, BuyXfr,
     * SellXfr or DividendXfr to a real account in another currency (ADR-0114 D13, D14),
     * paired with the trade amount, not the fee. Its sign follows from the action and
     * Amount, so the field holds none and a save applies one. Absent or null while there
     * is none; picking another transfer account drops it.
     */
    transferAmount?: number | null;
    /** True once the second amount is typed in, or seeded from a stored figure: it is
     *  never refilled from a rate then (ADR-0114 D14). Absent: it follows Amount. */
    transferAmountFixed?: boolean;
    feeAccountId: string | null;
    feeAmount: number | null;
    /**
     * The event's tags as this brokerage owns them (ADR-0009). Always an
     * array, never null. A create sends them; an edit sends them only when
     * they changed, and an emptied list clears them.
     *
     * Not in ACTION_LAYOUTS: tags apply to every action because they describe
     * the event, not its shape. Only the tag limit applies (see the editor).
     */
    tags: readonly string[];
}

/**
 * Seeds the draft's tax-date field from a header: the entered tax date, a value
 * on the posted day included, or '' when none was entered. The PATCH replaces
 * the whole record and sends '' as null, so a seed that blanked an entered
 * value would make an untouched save clear it (lib/taxDate.ts).
 */
export function seedTransactedAt(header: { transactedAt?: string | null }): string {
    return seedTaxDate(header.transactedAt);
}

/**
 * Per-field validation result. `null` on a key = field is OK. A
 * string = the message to render under the field. The orchestrator's
 * save handler also uses this to disable the Save button (any
 * non-null entry blocks save).
 */
export type ValidationErrors = Partial<Record<ValidationKey, string>>;

/**
 * Keys the validator emits errors for. Maps 1:1 to the field
 * components plus a few synthetic keys (`action`, `brokerageAccount`)
 * that don't have a dedicated field component but still need an
 * error surface (rendered in the form's header strip). `postedAt` is the
 * header's Date, which the form shows under its field.
 */
export type ValidationKey =
    | 'action'
    | 'postedAt'
    | 'brokerageAccount'
    | FieldKey
    | 'feeAmount'
    // The second amount, which the editor checks itself: whether it shows depends on
    // the transfer account's currency, which the draft alone does not know.
    | 'transferAmount';

/**
 * The draft as its action shows it: every field the action's layout does not show is
 * emptied. Switching the action keeps the other fields in the draft, so switching back
 * restores them, but a value no field shows is neither judged nor sent: a fee typed on a
 * Buy and then hidden by switching to Xfr would otherwise be refused by the server, with
 * no field left to clear it from. Validation and the save both read this.
 */
export function shownFieldsOnly(draft: InvestmentTxnDraft): InvestmentTxnDraft {
    if (!draft.action) return draft;
    const shown = new Set<FieldKey>(ACTION_LAYOUTS[draft.action]);
    return {
        ...draft,
        securityId: shown.has('security') ? draft.securityId : null,
        shares: shown.has('shares') ? draft.shares : null,
        sharesDerived: shown.has('shares') ? draft.sharesDerived : undefined,
        price: shown.has('price') ? draft.price : null,
        amount: shown.has('amount') ? draft.amount : null,
        categoryAccountId: shown.has('category') ? draft.categoryAccountId : null,
        transferAccountId: shown.has('transfer') ? draft.transferAccountId : null,
        transferAmount: shown.has('transfer') ? draft.transferAmount : null,
        feeAccountId: shown.has('fee') ? draft.feeAccountId : null,
        feeAmount: shown.has('fee') ? draft.feeAmount : null,
    };
}

/**
 * Pure validation function: given an action and a draft, return the
 * per-field error map. Judges only the fields the action shows
 * (`shownFieldsOnly`). No React deps. The orchestrator calls this on
 * every change and uses the result to:
 *   - decorate each field's error display
 *   - disable Save when any entry is non-null
 *
 * Mirrors the server's action × field matrix from ADR-0029. Tests
 * exercise this directly without rendering.
 */
export function validate(held: InvestmentTxnDraft): ValidationErrors {
    const draft = shownFieldsOnly(held);
    const errors: ValidationErrors = {};

    if (!draft.action) errors.action = 'Pick an action.';
    // The date every request is stamped with: a blank one cannot be saved. Reported with
    // the action, so a form missing both says both.
    const dateIssue = postedDateIssue(draft.postedAt);
    if (dateIssue !== null) errors.postedAt = dateIssue;
    if (!draft.action) return errors;
    if (!draft.brokerageAccountId) {
        errors.brokerageAccount = 'Brokerage account is required.';
    }

    const fields = ACTION_LAYOUTS[draft.action];
    for (const key of fields) {
        const fieldError = validateField(key, draft, draft.action);
        if (fieldError !== null) errors[key] = fieldError;
    }

    // Fee fields have a paired-presence rule that crosses two field
    // boundaries (account ⇔ amount). Surfaced on `feeAmount` so the
    // amount input shows the message under it.
    if (draft.feeAccountId && draft.feeAmount === null) {
        errors.feeAmount = 'Fee amount is required when a fee category is set.';
    } else if (!draft.feeAccountId && draft.feeAmount !== null) {
        errors.feeAmount = 'Pick a fee category, or clear the amount.';
    } else if (draft.feeAmount !== null && draft.feeAmount <= 0) {
        errors.feeAmount = 'Fee amount must be positive.';
    }
    return errors;
}

/**
 * Whether a typed share count has more decimal places than the security allows
 * (its share_decimals). Counted on the exact decimal the number's shortest text
 * names, so trailing zeros and float noise do not count: 0.1 is one place.
 */
export function exceedsSharePlaces(shares: number | null, allowed: number): boolean {
    if (shares === null || !Number.isFinite(shares)) return false;
    return placesOf(fromNumber(shares)) > allowed;
}

/** What follows the security's name in the refusal: its limit and where to change it. */
export function sharePlacesRefusalTail(allowed: number): string {
    return ` allows ${allowed} decimal ${allowed === 1 ? 'place' : 'places'} in shares. `
        + "Change it on the security's page.";
}

/** The refusal as one sentence: the field draws the name as a link, the list of reasons as text. */
export function sharePlacesSentence(securityName: string, allowed: number): string {
    return `${securityName}${sharePlacesRefusalTail(allowed)}`;
}

/** The refusal of a tag set past the limit, under the Tags field and among the reasons Save is blocked. */
export function tagLimitSentence(): string {
    return `This tag set can't grow past ${TAG_LIMIT} tags.`;
}

function validateField(
    key: FieldKey,
    draft: InvestmentTxnDraft,
    action: LedgerInvestmentAction,
): string | null {
    switch (key) {
        case 'security':
            // Required for every action except 'transfer' (which the
            // matrix already excludes); on 'misc' the field is shown
            // but optional, so accept null.
            if (action === 'misc') return null;
            return draft.securityId ? null : 'Security is required.';

        case 'shares': {
            if (draft.shares === null) return 'Shares are required.';
            if (draft.shares === 0) return 'Shares must be non-zero.';
            const sign = SHARES_SIGN_RULE[action];
            if (sign === 'positive' && draft.shares < 0)
                return 'Shares must be positive for this action.';
            if (sign === 'negative' && draft.shares > 0)
                return 'Shares must be negative for this action (sell).';
            return null;
        }

        case 'price':
            if (draft.price === null) return 'Price is required.';
            if (draft.price <= 0) return 'Price must be positive.';
            return null;

        case 'amount':
            // Misc / transfer / dividend_cash: sign is meaningful but
            // any non-zero value is acceptable. Server's matrix only
            // requires presence.
            if (draft.amount === null) return 'Amount is required.';
            if (draft.amount === 0) return 'Amount must be non-zero.';
            return null;

        case 'category':
            return draft.categoryAccountId
                ? null
                : 'Category is required for this action.';

        case 'transfer':
            return draft.transferAccountId
                ? null
                : 'Transfer destination is required for this action.';

        case 'fee':
            // Fee is always optional at the field level; the
            // paired-presence rule above handles account ⇔ amount.
            return null;
    }
}

/**
 * Convert a validated draft to the API request body. Caller should
 * have already confirmed via `validate(draft)` returns no errors
 * (otherwise the server will reject with the same matrix-driven
 * codes — but it's nicer to gate at the client too).
 *
 * `transferAmount` is the second amount as it is sent: the transfer account's own leg,
 * signed, on a transfer between currencies (ADR-0114 D13). Null leaves the key out, as a
 * category or same-currency transfer does, so its body is as before.
 */
export function draftToCreateRequest(
    draft: InvestmentTxnDraft,
    transferAmount: number | null = null,
): CreateInvestmentTransactionRequest {
    if (!draft.action || !draft.brokerageAccountId) {
        throw new Error('draftToCreateRequest called with incomplete draft.');
    }
    return {
        brokerageAccountId: draft.brokerageAccountId,
        postedAt: new Date(draft.postedAt).toISOString(),
        // Blank is "not entered", sent as null and stored NULL. This body also
        // serves a stored template edit and an investment Post or skip.
        transactedAt: taxDateToRequest(draft.transactedAt),
        action: draft.action,
        payee: draft.payee || null,
        memo: normalizeMemo(draft.memo),
        checkNumber: draft.checkNumber || null,
        securityId: draft.securityId,
        shares: draft.shares,
        ...(draft.sharesDerived ? { sharesDerived: true } : {}),
        price: draft.price,
        amount: draft.amount,
        categoryAccountId: draft.categoryAccountId,
        transferAccountId: draft.transferAccountId,
        ...(transferAmount !== null ? { transferAmount } : {}),
        feeAccountId: draft.feeAccountId,
        feeAmount: draft.feeAmount,
        // Always sent, never omitted. The editor holds the whole tag set, so an
        // emptied list has to reach the server as [] — omitting it is the
        // server's "leave them alone", which would make a tag impossible to
        // remove from this surface.
        tags: draft.tags,
    };
}

/** The memo and tags that differ from what the editor opened with; the rest are left out. */
function changedNotes(
    draft: Pick<InvestmentTxnDraft, 'memo' | 'tags'>,
    opened: { memo: string; tags: readonly string[] },
): { memo?: string | null; tags?: readonly string[] } {
    const memo = normalizeMemo(draft.memo);
    const notes: { memo?: string | null; tags?: readonly string[] } = {};
    if (memo !== normalizeMemo(opened.memo)) notes.memo = memo;
    if (!sameTagSet(draft.tags, opened.tags)) notes.tags = draft.tags;
    return notes;
}

/**
 * A stored template's create-shaped body (an investment reminder edit), with
 * memo and tags sent only when they differ from what the editor opened with.
 * The body replaces the template's shape, but its memo and tags follow
 * presence like the PATCH: an omitted memo or tag set is left as it is, so an
 * edit never clears what the editor could not show.
 */
export function draftToStoredRequest(
    draft: InvestmentTxnDraft,
    opened: { memo: string; tags: readonly string[] },
    transferAmount: number | null = null,
): CreateInvestmentTransactionRequest {
    const { memo: _memo, tags: _tags, ...rest } = draftToCreateRequest(draft, transferAmount);
    return { ...rest, ...changedNotes(draft, opened) };
}

/**
 * Convert a validated draft to a PATCH request body (ADR-0029). Same
 * shape as the create request — per ADR-0025 the PATCH-shape's nulls
 * mean "this field is null in the new state," NOT "leave alone." The
 * supplied draft IS the new state of the world.
 *
 * Except memo and tags, which follow PRESENCE: sent only when they differ from
 * what the editor opened with (`opened`). An omitted memo is left as it is, so
 * an untouched save from a brokerage that shows the other side's memo writes
 * nothing, and never copies that memo onto the brokerage as its own.
 */
export function draftToPatchRequest(
    draft: InvestmentTxnDraft,
    opened: { memo: string; tags: readonly string[] },
    transferAmount: number | null = null,
): PatchInvestmentTransactionRequest {
    if (!draft.action || !draft.brokerageAccountId) {
        throw new Error('draftToPatchRequest called with incomplete draft.');
    }
    const notes = changedNotes(draft, opened);
    return {
        brokerageAccountId: draft.brokerageAccountId,
        postedAt: new Date(draft.postedAt).toISOString(),
        // Wholesale replace: null stores "not entered", a value is stored as
        // entered. An entered tax date survives an unrelated edit because the
        // seed carries it into the draft unchanged, same-day included.
        transactedAt: taxDateToRequest(draft.transactedAt),
        action: draft.action,
        payee: draft.payee || null,
        checkNumber: draft.checkNumber || null,
        securityId: draft.securityId,
        shares: draft.shares,
        ...(draft.sharesDerived ? { sharesDerived: true } : {}),
        price: draft.price,
        amount: draft.amount,
        categoryAccountId: draft.categoryAccountId,
        transferAccountId: draft.transferAccountId,
        ...(transferAmount !== null ? { transferAmount } : {}),
        feeAccountId: draft.feeAccountId,
        feeAmount: draft.feeAmount,
        ...notes,
    };
}
