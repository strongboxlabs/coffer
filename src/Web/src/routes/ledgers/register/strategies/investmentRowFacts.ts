import investmentActionWords from '@/lib/investmentActionWords.json';
import { displayAccountPath } from '@/lib/accountPath';
import { readOnlyBadge } from '@/lib/annotations/notes';
import { categoryChipVariant } from '@/lib/categoryChip';
import { formatLedgerDateLong } from '@/lib/dates';
import { formatCurrency, formatPrice, formatShares } from '@/lib/money';
import {
    type BalanceFact,
    balanceFact,
    hintDetectedText,
    inheritedFromName,
    otherLegFact,
    provenanceLabel,
    readOnlyBadgeWords,
    rowAmountText,
} from '@/lib/registerRowFacts';
import type { InvestmentRow, LedgerInvestmentAction, NotesKind } from '@/lib/types';

import { taxDateSubLabel } from '../bank/columns';
import { isScheduled } from '../shell/registerStatus';

/**
 * What an investment register row says, decided apart from the markup that draws it.
 * The desktop cells (`investmentStrategy`'s slots and the row's amount and balance) read
 * every rule from here, and any other surface that draws the same row (a phone card, a
 * sheet header) reads the same facts, so no two surfaces decide one rule twice: which
 * word the action wears, when the shares line prints, whether the fee or the settled
 * figure sits under the Amount, which chips a row carries and in what colour.
 *
 * Pure module (no React). The register's account currency is passed in, never read off
 * the row: the price and the fee are the brokerage's, as the Amount is (ADR-0114 D7).
 */

// ---- Words -------------------------------------------------------------------------

/** The one word each investment action is shown as (ADR-0027's display words).
 *  Every surface that names an action reads it from here: the register's chip and
 *  hint chip, the home lists, a merge candidate, the editor's action picker
 *  (`ACTION_PICKER_ENTRIES`) and a security page's transactions, so no two of them
 *  can name an action differently.
 *  The table is the JSON file the API embeds too, so the register's Action sort,
 *  which the server runs because the register loads in pages, orders by these words.
 *  Typed as keyed by every action, so a new one cannot be added without its word. */
const ACTION_LABEL: Readonly<Record<LedgerInvestmentAction, string>> = investmentActionWords;

/** The word for an action, a derived one (`Xfr`) included. Exported so anything
 *  that names a row's action names it the same way. */
export function formatInvestmentAction(action: string): string {
    const labels: Readonly<Record<string, string | undefined>> = ACTION_LABEL;
    return labels[action] ?? action;
}

/** The security as the register's security cell names it: `TICKER · Name`, or the
 *  name alone without a ticker. Null for an action with no security (Xfr, Misc). */
export function securityLabel(txn: InvestmentRow): string | null {
    if (!txn.securityTicker && !txn.securityName) return null;
    return txn.securityTicker
        ? `${txn.securityTicker} · ${txn.securityName ?? ''}`.trim()
        : (txn.securityName ?? '');
}

// ---- Action ------------------------------------------------------------------------

/** What the Action cell shows. Mig 108 / ADR-0036: it reads `derivedAction`, not
 *  `investmentAction`: an originating-side row carries the header's action in both, and a
 *  per-posting TARGET row (a paycheck split, a manual transfer landing in a brokerage cash
 *  sleeve) has no `investmentAction` but a derived `Xfr`.
 *  - `action`: the row's action, as a word.
 *  - `hint`: no action, but sync's classifier detected one (ADR-0031 Phase 3d.2) on a row
 *    the user has not upgraded yet; `detectedText` is what that hint says.
 *  - `unset`: neither. */
export type ActionFact =
    | { kind: 'action'; word: string }
    | { kind: 'hint'; word: string; detectedText: string }
    | { kind: 'unset' };

export function actionFact(txn: Pick<InvestmentRow, 'derivedAction' | 'investmentAction' | 'ingestActionHint'>): ActionFact {
    const action = txn.derivedAction ?? txn.investmentAction;
    if (action) return { kind: 'action', word: formatInvestmentAction(action) };
    if (txn.ingestActionHint) {
        const word = formatInvestmentAction(txn.ingestActionHint);
        return { kind: 'hint', word, detectedText: hintDetectedText(word) };
    }
    return { kind: 'unset' };
}

/** MD's investment check_number markers (Auto / EXfr / Xfr, or a plain cheque number):
 *  a qualifier on the action, displaced from the date cell by the tax date. */
export function checkMarkerFact(txn: Pick<InvestmentRow, 'checkNumber'>): string | null {
    return txn.checkNumber ?? null;
}

// ---- Dates -------------------------------------------------------------------------

/** The tax date's line under the date ("tax <date>"), only when one was entered. */
export function taxDateFact(txn: Pick<InvestmentRow, 'transactedAt'>): string | null {
    const label = taxDateSubLabel(txn);
    return label ? `tax ${label}` : null;
}

// ---- Security, shares and price ----------------------------------------------------

/** The Security cell: the label, and `N sh @ <price>` beneath it when the row carries a
 *  non-zero quantity and a non-zero price. The count is the exact one stored (ADR-0119
 *  D14), unsigned; the price is in the register's currency. */
export interface SecurityFact {
    label: string;
    sharesAtPrice: string | null;
}

export function securityFact(txn: InvestmentRow, currency: string): SecurityFact | null {
    const label = securityLabel(txn);
    if (label === null) return null;
    const hasQtyPrice =
        txn.quantity !== null &&
        txn.quantity !== 0 &&
        txn.unitPrice !== null &&
        txn.unitPrice !== 0;
    return {
        label,
        sharesAtPrice: hasQtyPrice
            ? `${formatShares(Math.abs(txn.quantity!))} sh @ ${formatPrice(txn.unitPrice!, currency)}`
            : null,
    };
}

// ---- Amount ------------------------------------------------------------------------

/**
 * The Amount and the one line that may sit under it.
 *
 * Two possible subtitles share the line and only one can win. The FEE (the aggregator
 * sums the fee legs of an event onto `feeAmount`) wins whenever there is one, because it
 * is the one the Amount does not already imply: on a fee-consumed sale the fee and the
 * settled figure are the SAME NUMBER by construction, so showing both would print it
 * twice under a zero. The SETTLED figure (ADR-0073 D1's trade value) shows only where
 * the Amount is uninformative, i.e. exactly zero: ADR-0028's net is structurally zero for
 * a cash-neutral event (a reinvestment, an in-kind transfer, a sale a fee consumes). On a
 * row whose net is real, the net is the answer. The settled line is reached only on a row
 * with no fee, so no comparison of the two figures is needed, at any currency's places
 * (ADR-0114 D15).
 */
export interface AmountFact {
    /** The signed Amount, in the currency the row names. */
    text: string;
    /** A debit: the cell draws it red unless the row is scheduled. */
    negative: boolean;
    subtitle: { kind: 'fee' | 'settled'; text: string } | null;
}

export function amountFact(txn: InvestmentRow, currency: string): AmountFact {
    const fee = txn.feeAmount ?? null;
    const settled = txn.settledAmount ?? null;
    let subtitle: AmountFact['subtitle'] = null;
    if (fee !== null) {
        subtitle = { kind: 'fee', text: `fee ${formatCurrency(fee, currency)}` };
    } else if (txn.amount === 0 && settled !== null && settled !== 0) {
        subtitle = { kind: 'settled', text: `settled ${formatCurrency(settled, currency)}` };
    }
    return { text: rowAmountText(txn), negative: txn.amount < 0, subtitle };
}

// ---- Category, transfer, fee and tags ----------------------------------------------

type ChipVariant = ReturnType<typeof categoryChipVariant>;

export interface AccountChipFact {
    /** The account as the register names it (its path where it knows one). */
    label: string | null | undefined;
    variant: ChipVariant;
}

export interface TransferChipFact extends AccountChipFact {
    /** The transfer account's own figure and the way the money moved, on a transfer
     *  between currencies (ADR-0114 D13, D14); null when the transfer mirrors. */
    otherLeg: { figure: string; title: string } | null;
}

/**
 * The Category | Transfer line, the Fee line and whether tags follow. The aggregator
 * stamps each leg's role onto the row: the income leg (or a fee leg at index 0) is the
 * category, the transfer leg the transfer account, a later fee leg the fee category.
 * A chip exists only when its account is named, and a cell with none and no tags is
 * empty: no placeholder, the colour and the Action already say what each chip means.
 * Tags are header-level (ADR-0009) and apply to every action, so they can be the only
 * thing in the cell. Null when there is nothing to draw.
 */
export interface AccountFacts {
    category: AccountChipFact | null;
    transfer: TransferChipFact | null;
    fee: AccountChipFact | null;
    hasTags: boolean;
}

export function accountFacts(
    txn: InvestmentRow,
    accountPaths: ReadonlyMap<string, string> | undefined,
    /** The ledger's system category ids: their chip is neutral. */
    systemCategoryIds: ReadonlySet<string>,
): AccountFacts | null {
    const isSystem = (id: string | null | undefined) =>
        id !== null && id !== undefined && systemCategoryIds.has(id);
    const hasCategory = !!txn.categoryAccountName;
    const hasTransfer = !!txn.transferAccountName;
    const hasFee = !!txn.feeCategoryName;
    const hasTags = txn.tags.length > 0;
    if (!hasCategory && !hasTransfer && !hasFee && !hasTags) return null;

    const category = hasCategory
        ? {
            label: displayAccountPath(accountPaths, txn.categoryAccountId, txn.categoryAccountName),
            variant: categoryChipVariant(
                txn.categoryAccountName!,
                txn.categoryAccountType ?? null,
                txn.categoryAccountId ?? null,
                isSystem(txn.categoryAccountId),
            ),
        }
        : null;
    const transferLabel = hasTransfer
        ? displayAccountPath(accountPaths, txn.transferAccountId, txn.transferAccountName)
        : null;
    const transfer = hasTransfer
        ? {
            label: transferLabel,
            variant: categoryChipVariant(
                txn.transferAccountName!,
                txn.transferAccountType ?? null,
                txn.transferAccountId ?? null,
                isSystem(txn.transferAccountId),
            ),
            otherLeg: otherLegFact(txn.transferAmount, txn.transferCurrencyCode, txn.amount, transferLabel),
        }
        : null;
    const fee = hasFee
        ? {
            label: displayAccountPath(accountPaths, txn.feeCategoryId, txn.feeCategoryName),
            variant: categoryChipVariant(txn.feeCategoryName!, 'category', null, isSystem(txn.feeCategoryId)),
        }
        : null;
    return { category, transfer, fee, hasTags };
}

// ---- Read-only badge ---------------------------------------------------------------

/** A read-only row names where it is edited: the split's own register, or the brokerage
 *  the event belongs to. Null on a row that is editable here. */
export function readOnlyBadgeFact(
    notesKind: NotesKind,
    isReadOnly: boolean,
): { text: string; sentence: string } | null {
    const badge = isReadOnly ? readOnlyBadge(notesKind) : null;
    return badge === null ? null : readOnlyBadgeWords(badge);
}

// ---- The whole row -----------------------------------------------------------------

export interface InvestmentRowFactsCtx {
    /** The register's account currency, the one the Amount's subtitle and the price are in. */
    currency: string;
    accountPaths: ReadonlyMap<string, string> | undefined;
    systemCategoryIds: ReadonlySet<string>;
    /** The user's local calendar day, for the scheduled mark. */
    today: Date;
}

/** Everything one investment register row prints, as words and flags. */
export interface InvestmentRowFacts {
    /** The posted date, long form. */
    date: string;
    /** "tax <date>", when a tax date was entered. */
    taxDate: string | null;
    action: ActionFact;
    /** MD's check_number markers (Auto / EXfr / Xfr, or a cheque number): a qualifier on
     *  the action. */
    checkMarker: string | null;
    readOnlyBadge: { text: string; sentence: string } | null;
    payee: string | null;
    /** Where the row came from, as the provenance icon's label says it. */
    provenance: string;
    /** The memo this register shows, and where an inherited one is from. */
    memo: { text: string; inherited: boolean; from: string | null } | null;
    tags: { tags: readonly string[]; inherited: boolean; from: string | null };
    accounts: AccountFacts | null;
    security: SecurityFact | null;
    amount: AmountFact;
    balance: BalanceFact;
    needsReview: boolean;
    scheduled: boolean;
}

export function investmentRowFacts(txn: InvestmentRow, ctx: InvestmentRowFactsCtx): InvestmentRowFacts {
    const from = inheritedFromName(txn, ctx.accountPaths);
    return {
        date: formatLedgerDateLong(txn.postedAt),
        taxDate: taxDateFact(txn),
        action: actionFact(txn),
        checkMarker: checkMarkerFact(txn),
        readOnlyBadge: readOnlyBadgeFact(txn.notesKind, txn.isReadOnly),
        payee: txn.payee,
        provenance: provenanceLabel(txn.origin, txn.providerKey, txn.isMergeWinner),
        memo: txn.memo ? { text: txn.memo, inherited: txn.memoInherited, from } : null,
        tags: { tags: txn.tags, inherited: txn.tagsInherited, from },
        accounts: accountFacts(txn, ctx.accountPaths, ctx.systemCategoryIds),
        security: securityFact(txn, ctx.currency),
        amount: amountFact(txn, ctx.currency),
        balance: balanceFact(txn),
        needsReview: txn.needsReview,
        scheduled: isScheduled(txn, ctx.today),
    };
}
