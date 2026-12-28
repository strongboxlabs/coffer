import { displayAccountPath } from '@/lib/accountPath';
import { readOnlyBadge } from '@/lib/annotations/notes';
import { categoryChipVariant } from '@/lib/categoryChip';
import { formatLedgerDate, formatLedgerDateLong } from '@/lib/dates';
import {
    type BalanceFact,
    balanceFact,
    inheritedFromName,
    otherLegFact,
    provenanceLabel,
    readOnlyBadgeWords,
    rowAmountText,
} from '@/lib/registerRowFacts';
import { groupCurrency } from '@/lib/splitCollapse';
import type { BankRow, NotesKind, RegisterRowBase } from '@/lib/types';

import { isScheduled, resolveRowStatus, type RowStatus } from '../shell/registerStatus';

/**
 * What a bank register row says, decided apart from the markup that draws it. The desktop
 * cells (`bankStrategy`'s slots and `bankRowStrategy`'s three bodies) read every rule from
 * here, and any other surface that draws the same row (a phone card, a sheet header) reads
 * the same facts, so no two surfaces decide one rule twice: which words the read-only badge
 * wears, when the tax date prints, which chip a row carries and in what colour, what a
 * transfer between currencies adds after the chip, what the Amount and the Balance print,
 * and when a split parent has no net.
 *
 * Pure module (no React). Nothing here reads the account's own currency: every figure is in
 * the currency its row names (ADR-0114 D7), which on a category register differs row to row.
 */

// ---- Dates, status and the check number ---------------------------------------------

/**
 * The short tax-date label to render under the posted date: the entered tax date whenever
 * there is one, a value on the posted day included, and `null` when none was entered (the
 * common case). The row carries the stored value only, so an entered date is never
 * confused with the implied one, which is the posted date already shown.
 *
 * Structurally typed rather than tied to BankRow: the investment register prints the same
 * sub-label, and importing from `bank/` would be the wrong dependency direction.
 */
export function taxDateSubLabel(txn: { transactedAt?: string | null }): string | null {
    return txn.transactedAt ? formatLedgerDate(txn.transactedAt) : null;
}

/** The tax date's line under the date ("tax <date>"), only when one was entered. */
export function taxDateFact(txn: { transactedAt?: string | null }): string | null {
    const label = taxDateSubLabel(txn);
    return label ? `tax ${label}` : null;
}

/**
 * True when this bank-register row's canonical owner is an investment header (a Buy / Sell /
 * Dividend / Misc cash leg landing in a bank account: read-only here; edit + delete belong
 * on the brokerage register).
 *
 * Under the account-domain discriminant (ADR-0030 §2) a bank account's rows are all
 * `BankRow`, which carries no `investmentAction`. The signal moves to the universal
 * `derivedAction`: the view defines it as `COALESCE(header.action, 'Xfr' on transfer-shape
 * legs)` (mig 108), so it is non-null-and-not-`'Xfr'` exactly when the owning header
 * carries an investment action: equivalent to the former `investmentAction !== null` test,
 * sourced from a field that survives on bank rows. A plain bank transfer leg reads
 * `derivedAction === 'Xfr'` (the synthesized marker) and is NOT investment-owned; a plain
 * non-transfer bank row reads `null`.
 */
export function isInvestmentOwnedRow(txn: Pick<BankRow, 'derivedAction'>): boolean {
    return txn.derivedAction !== null && txn.derivedAction !== 'Xfr';
}

/**
 * Whether a row's status glyph is not tappable: a scheduled row, a pending one and every
 * row for a viewer (who changes no status). The register-wide rule; a split parent reads it
 * off its canonical leg.
 */
export function isStatusStatic(txn: RegisterRowBase, today: Date, canEdit: boolean): boolean {
    return resolveRowStatus(txn, today) === 'scheduled'
        || txn.isPending
        || !canEdit;
}

// ---- Read-only badge ----------------------------------------------------------------

/**
 * What a read-only row says about itself, in the bank register's words: the badge's text
 * and the sentence that names where the row is edited. An investment event's counterpart
 * is worded for this side (the brokerage register); a split line seen from its other side
 * names the split's own register, as the shared wording does. Null on a row that is
 * editable here.
 */
export function bankReadOnlyBadgeFact(
    notesKind: NotesKind,
    isReadOnly: boolean,
): { text: string; sentence: string } | null {
    const badge = isReadOnly ? readOnlyBadge(notesKind) : null;
    if (badge === null) return null;
    const words = readOnlyBadgeWords(badge);
    return badge === 'investment'
        ? { text: words.text, sentence: 'Row owned by an investment transaction · view + edit in the brokerage register' }
        : words;
}

// ---- Chips ---------------------------------------------------------------------------

type ChipVariant = ReturnType<typeof categoryChipVariant>;

/** A chip: the account as the register names it (its path where it knows one), and its colour. */
export interface BankChipFact {
    label: string | null | undefined;
    variant: ChipVariant;
}

/** The counterparty chip, and on a transfer between currencies the other leg's own figure
 *  and the way the money moved for that account; null when the transfer mirrors. */
export interface BankCounterpartyFact extends BankChipFact {
    otherLeg: { figure: string; title: string } | null;
}

const isSystem = (systemCategoryIds: ReadonlySet<string>, id: string | null | undefined) =>
    id !== null && id !== undefined && systemCategoryIds.has(id);

/**
 * The counterparty chip of a row (or of one line of a split): the category on an account's
 * register, the paying account on a category's. Its label is the full parent-to-child path
 * where `accountPaths` knows one; its colour is neutral for the ledger's system category.
 * Null when the row names no counterparty (the surface prints its own placeholder).
 */
export function counterpartyFact(
    row: Pick<BankRow,
        'counterpartyAccountId' | 'counterpartyAccountName' | 'counterpartyAccountType'
        | 'counterpartyAmount' | 'counterpartyCurrencyCode' | 'amount'>,
    accountPaths: ReadonlyMap<string, string> | undefined,
    /** The ledger's system category ids: their chip is neutral. */
    systemCategoryIds: ReadonlySet<string>,
): BankCounterpartyFact | null {
    if (!row.counterpartyAccountName) return null;
    const label = displayAccountPath(accountPaths, row.counterpartyAccountId, row.counterpartyAccountName);
    return {
        label,
        variant: categoryChipVariant(
            row.counterpartyAccountName,
            row.counterpartyAccountType,
            row.counterpartyAccountId,
            isSystem(systemCategoryIds, row.counterpartyAccountId),
        ),
        otherLeg: otherLegFact(row.counterpartyAmount, row.counterpartyCurrencyCode, row.amount, label),
    };
}

/**
 * Subtree rollup only: the row's OWN category, when it isn't the one in the breadcrumb.
 * Full parent/child path, like every other category shown outside a tree. Leads the cell
 * because it answers "what is this row" before the counterparty answers "against what".
 * Null on any other register, and on a row filed under the rollup's own root.
 */
export function rollupOwnPathFact(
    row: Pick<BankRow, 'accountId'>,
    accountPaths: ReadonlyMap<string, string> | undefined,
    rollupRootId: string | null | undefined,
    systemCategoryIds: ReadonlySet<string>,
): BankChipFact | null {
    const ownPath = rollupRootId != null && row.accountId !== rollupRootId
        ? displayAccountPath(accountPaths, row.accountId, null)
        : null;
    if (!ownPath) return null;
    return {
        label: ownPath,
        variant: categoryChipVariant(ownPath, 'category', row.accountId, isSystem(systemCategoryIds, row.accountId)),
    };
}

// ---- Amount and balance ---------------------------------------------------------------

/** The signed Amount in the currency its row names, and whether the cell draws it red. */
export interface BankAmountFact {
    text: string;
    /** A debit: the cell draws it red unless the row is scheduled. */
    negative: boolean;
}

export function bankAmountFact(row: Pick<BankRow, 'amount' | 'currencyCode'>): BankAmountFact {
    return { text: rowAmountText(row), negative: row.amount < 0 };
}

// ---- A split ------------------------------------------------------------------------

/**
 * Whether a split parent has no net: a category's split paid from accounts in different
 * currencies, since no figure adds currencies (ADR-0114 D7). Its Amount reads the mixed
 * marker, and the 0 standing in for the net is never printed.
 */
export function splitParentIsMixed(legs: readonly BankRow[] | undefined): boolean {
    return legs !== undefined && groupCurrency(legs) === null;
}

// ---- The whole row --------------------------------------------------------------------

export interface BankRowFactsCtx {
    accountPaths: ReadonlyMap<string, string> | undefined;
    systemCategoryIds: ReadonlySet<string>;
    /** A category's id while the subtree widening is on, else null: rows from a descendant
     *  then name their own sub-category. */
    rollupRootId?: string | null;
    /** The user's local calendar day, for the scheduled mark. */
    today: Date;
    /** The reader may write to the ledger: false for a viewer, whose status never cycles. */
    canEdit: boolean;
}

/** Everything one bank register row prints, as words and flags. */
export interface BankRowFacts {
    /** The posted date, as the desktop prints it. */
    date: string;
    /** The posted date, long form. */
    dateLong: string;
    /** "tax <date>", when a tax date was entered. */
    taxDate: string | null;
    checkNumber: string | null;
    status: RowStatus;
    /** The status glyph is not tappable: scheduled, pending, or a viewer. */
    statusStatic: boolean;
    scheduled: boolean;
    needsReview: boolean;
    readOnly: boolean;
    readOnlyBadge: { text: string; sentence: string } | null;
    payee: string | null;
    /** Where the row came from, as the provenance icon's label says it. */
    provenance: string;
    /** The memo this register shows, and where an inherited one is from. */
    memo: { text: string; inherited: boolean; from: string | null } | null;
    tags: { tags: readonly string[]; inherited: boolean; from: string | null };
    /** The row's own category, on a subtree rollup of another category. */
    ownPath: BankChipFact | null;
    counterparty: BankCounterpartyFact | null;
    amount: BankAmountFact;
    balance: BalanceFact;
}

export function bankRowFacts(txn: BankRow, ctx: BankRowFactsCtx): BankRowFacts {
    const from = inheritedFromName(txn, ctx.accountPaths);
    return {
        date: formatLedgerDate(txn.postedAt),
        dateLong: formatLedgerDateLong(txn.postedAt),
        taxDate: taxDateFact(txn),
        checkNumber: txn.checkNumber ?? null,
        status: resolveRowStatus(txn, ctx.today),
        statusStatic: isStatusStatic(txn, ctx.today, ctx.canEdit),
        scheduled: isScheduled(txn, ctx.today),
        needsReview: txn.needsReview,
        readOnly: txn.isReadOnly,
        readOnlyBadge: bankReadOnlyBadgeFact(txn.notesKind, txn.isReadOnly),
        payee: txn.payee,
        provenance: provenanceLabel(txn.origin, txn.providerKey, txn.isMergeWinner),
        memo: txn.memo ? { text: txn.memo, inherited: txn.memoInherited, from } : null,
        tags: { tags: txn.tags, inherited: txn.tagsInherited, from },
        ownPath: rollupOwnPathFact(txn, ctx.accountPaths, ctx.rollupRootId, ctx.systemCategoryIds),
        counterparty: counterpartyFact(txn, ctx.accountPaths, ctx.systemCategoryIds),
        amount: bankAmountFact(txn),
        balance: balanceFact(txn),
    };
}
