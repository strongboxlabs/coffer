import { monthLabel } from '@/lib/calendar';
import { formatLedgerDate } from '@/lib/dates';
import type { ConsistencyMismatch, ProjectionConsistency } from '@/lib/types';
import type { UnfitAmountAdvisory, UnfitAmountReason } from '@/lib/types/ledger';

/**
 * What Settings → General says about a consistency report, as data: the words and the targets of
 * its links. The desktop panel draws them as JSX and the phone's General draws them in its own
 * cards, so the sentences and the rule for where a finding links live here, once.
 */

/** The `reason` of a finding for a row stored where the rule derives none: a running
 *  balance on a row the register skips, which the balances repair removes
 *  (`ConsistencyReasons.NotDerived` in the API). */
export const NOT_DERIVED = 'extra';

/** Human labels for the projection keys the API returns. */
export const PROJECTION_LABELS: Record<string, string> = {
    balances: 'Running balances',
    holdings: 'Holdings and cost basis',
    realized_gains: 'Realized gains',
    posting_counts: 'Posting counts',
    trade_prices: 'Prices from trades',
    stored_notes: 'Memos and tags shown',
    holdings_currency: 'Holdings currency',
    quote_currency: 'Fetched price currencies',
    category_amounts: 'Category amounts',
    reminder_auto_post: 'Reminder auto-post',
    transfer_lots: 'Transfer lots',
    stray_cleared_marks: 'Reconciliation marks',
};

/** The label of a projection key, or the key itself where this SPA does not know it. */
export function projectionLabel(projection: string): string {
    return PROJECTION_LABELS[projection] ?? projection;
}

/** The kind of a fetched-price currency finding (ADR-0114 D5): a security whose
 *  currency Yahoo Finance has not confirmed since prices were all stamped USD. */
export const CURRENCY_UNCONFIRMED = 'unconfirmed';

/**
 * Why the quote currencies' repair left a security as it was, by the code the server
 * names (its Yahoo lookup's, or that it could not be asked). A code not listed shows
 * the server's own words.
 */
export const NOT_REPAIRED_REASONS: Record<string, string> = {
    'quote-symbol-not-public': 'its symbol is not public, so Yahoo Finance was not asked',
    'rate-limited': 'Yahoo Finance was limiting requests; repair again later',
    'fetch-failed': 'Yahoo Finance could not be reached; repair again later',
    'parse-failed': 'Yahoo Finance answered with something Coffer could not read; repair again later',
    'ticker-not-resolved': 'Yahoo Finance does not know its symbol',
    'currency-missing': 'Yahoo Finance names no currency for it',
    'currency-unknown': 'Yahoo Finance names a currency Coffer does not recognise',
    'currency-invalid': 'Yahoo Finance names a currency Coffer does not recognise',
};

/**
 * What pressing Repair will actually DO, per projection.
 *
 * A report that names a disagreement and offers a button gives the reader no way to
 * judge whether pressing it is safe — a stored figure beside an expected one is a
 * fact, not a decision. These say which direction the write goes and what it cannot touch,
 * so the choice can be made without reading the migration.
 */
export const REPAIR_EFFECT: Record<string, string> = {
    balances: 'Repair replays each account from its opening balance, rewrites the running balances, and removes any running balance stored on a row the register skips. It does not change any transaction.',
    holdings: 'Repair replays the FIFO walk and rewrites quantity and cost basis for the positions listed. It does not change any transaction.',
    realized_gains: 'Repair replays the FIFO walk and rewrites the realized gain rows for the positions listed. It does not change any transaction.',
    posting_counts: 'Repair recounts the postings on each header listed. It does not change any amount.',
    trade_prices: "Repair writes the expected price — what the day's last trade implies, in the currency of the brokerage that made that trade — over the stored one, and removes a price set by a trade too small to set one, so that day takes the security's previous price. An imported trade too small for its recorded figures to give its price can't set one. A price you entered by hand, or one from a quote feed, outranks a trade and is never changed. Prices no trade backs any more are not repaired here; they are listed under Prices worth a look. It does not change any transaction.",
    stored_notes: 'Repair recalculates the memo and tags each register shows for the transactions listed, from what you entered. It does not change any memo, tag or amount.',
    holdings_currency: "This happens when a brokerage's currency was changed in an earlier version. Repair records each brokerage's holdings in its own currency. Nothing is converted, and no price or transaction changes.",
    reminder_auto_post: 'This happens when a reminder set to auto-post was imported from Moneydance, or saved, by an earlier version that did not turn the job on. Repair turns the job on at its default time, as saving such a reminder does; the Reminders page changes its time. From its next run the job posts what is due, including occurrences already past due within its catch-up window that nobody posted or skipped; post or skip those on the Reminders page first if you do not want them posted. Repair itself changes no reminder or transaction.',
    quote_currency: "Repair asks Yahoo Finance for each security's currency, records it, and stamps that currency on the security's fetched prices. The prices are not changed, except that a price quoted in a minor unit, such as pence, is converted to the major unit. Prices you entered, imported or that came from a trade are not touched. It needs Yahoo Finance on for you in Settings → Quotes.",
    category_amounts: "This happens when a Moneydance import kept a category line's own figure where the account that paid it is in another currency. Repair sets each line listed to the paying account's amount, negated, as every category line now is. No account's balance changes; the category's totals then show what was paid.",
    transfer_lots: 'This happens when a transfer of shares was planned from the lots held on the day it was entered, not on its own date, so it holds lots another move or sale had already taken. Repair plans each transfer listed again from the lots held on its own date, oldest first. No cash and no share count changes; the cost basis it carries, and the gains on later sales of those shares, follow the lots it holds.',
    stray_cleared_marks: "This happens when a category's or a holdings account's line carries a reconciliation mark of any status, which no register reconciles. Earlier versions left them: the change to a status per account copied each transaction's status onto its holdings lines, and a line moved to another account kept its mark. Repair removes the marks listed. No amount changes; only a category's or a holdings account's cleared figure moves, as it stops counting those lines.",
};

/** What Repair does for a projection this SPA has no sentence for. */
const REPAIR_EFFECT_FALLBACK =
    'Repair recalculates these figures from the transactions and stores the result.';

/** The sentence under an out-of-step projection that says what its Repair will do. */
export function repairEffect(projection: string): string {
    return REPAIR_EFFECT[projection] ?? REPAIR_EFFECT_FALLBACK;
}

/**
 * What an unhealthy row counts, after its label, as words around a count: "N of M" with what
 * the projection is derived from. The holdings currency's rows are brokerages, counted in
 * the reader's terms ("N of M brokerages out of step", "brokerage" when M is 1), and
 * each one is listed by the server as "<brokerage> · its holdings are recorded in X,
 * but the brokerage is in Y", the words the notifications use too. The reminder auto-post
 * row examines the ledger's one job, so it says the job is not set up, and the server's
 * one line says how many reminders that leaves unposted.
 *
 * `{ kind: 'job' }` is that one sentence; `{ kind: 'count' }` reads "<count> of <checked> <rest>",
 * the count in bold.
 */
export type OutOfStepWords =
    | { kind: 'job'; text: string }
    | { kind: 'count'; count: number; checked: number; rest: string };

export function outOfStepWords(p: ProjectionConsistency): OutOfStepWords {
    const one = p.checked === 1;
    const counted = (rest: string): OutOfStepWords => (
        { kind: 'count', count: p.mismatchedCount, checked: p.checked, rest }
    );
    switch (p.projection) {
        case 'reminder_auto_post':
            return { kind: 'job', text: 'the auto-post job is not set up' };
        case 'quote_currency':
            return counted(`${one ? 'security' : 'securities'} out of step`);
        case 'holdings_currency':
            return counted(`${one ? 'brokerage' : 'brokerages'} out of step`);
        case 'transfer_lots':
            return counted(`${one ? 'transfer' : 'transfers'} out of step`);
        case 'stray_cleared_marks':
            return counted(`${one ? 'mark' : 'marks'} on a line no register reconciles`);
        // ADR-0114 D15: counted in category lines, each a posting of one real line and one
        // category line.
        case 'category_amounts':
            return counted(`${one ? 'category line' : 'category lines'} out of step`);
        default:
            return counted('disagree');
    }
}

/** The plain-text form of {@link outOfStepWords}, for a screen that draws no bold. */
export function outOfStepText(p: ProjectionConsistency): string {
    const words = outOfStepWords(p);
    return words.kind === 'job' ? words.text : `${words.count} of ${words.checked} ${words.rest}`;
}

/**
 * Where a finding of a projection links. Where the report can name the transaction behind
 * the figure, it links to it: judging whether to repair means looking at that trade, and
 * retyping a date into a register to find it is work the row already has the answer to.
 *
 * - `text`: no link. A running balance stored on a row the register skips (hidden, merged
 *   away, a reminder's template) has no register that can show that row. A not-derived row
 *   that names a security (a trade price set by a trade too small to set one) has no one
 *   trade behind it either, and falls to the security link.
 * - `register`: the account's register at the transaction. A hidden row is in its register's
 *   Hidden view alone (ADR-0072 D1), so its link opens that view.
 * - `security`: a position with no one transaction behind it (a holdings or realized-gain
 *   row): the security's page is where it is judged.
 */
export type MismatchTarget =
    | { kind: 'text' }
    | { kind: 'register'; accountId: string; search: { focus: string; status?: 'hidden' } }
    | { kind: 'security'; securityId: string };

export function mismatchTarget(m: ConsistencyMismatch): MismatchTarget {
    if (m.reason === NOT_DERIVED && !m.securityId) return { kind: 'text' };
    if (m.accountId && m.headerId) {
        return {
            kind: 'register',
            accountId: m.accountId,
            search: { focus: m.headerId, ...(m.hidden === true ? { status: 'hidden' as const } : {}) },
        };
    }
    if (m.securityId) return { kind: 'security', securityId: m.securityId };
    return { kind: 'text' };
}

/**
 * What follows a finding's scope and field: where there IS a difference, the stored figure and
 * the expected one. A finding with no figure to compare, such as a currency mismatch, carries
 * 0 and 0, and "stored 0, expected 0" would be noise dressed as a finding, so it has none. The
 * rule derives no figure for a not-derived row, so "expected 0" would read as a balance that
 * should be zero.
 */
export function mismatchDetail(m: ConsistencyMismatch): string | null {
    if (m.reason === NOT_DERIVED) return `: stored ${m.stored}, none expected`;
    return m.stored === m.expected ? null : `: stored ${m.stored}, expected ${m.expected}`;
}

/** Why a security the quote currencies' repair left as it was is still listed. */
export function notRepairedReason(m: ConsistencyMismatch): string {
    return NOT_REPAIRED_REASONS[m.reason ?? ''] ?? m.field;
}

/**
 * Why the Category amounts repair cannot set a category line it leaves in "Amounts with
 * more decimals than their currency" (ADR-0114 D15), shown muted after the line. A reason
 * this SPA does not know shows nothing, as a line with none does.
 */
export const UNFIT_REASON_TEXT: Partial<Record<UnfitAmountReason, string>> = {
    'category-line-between-categories': 'both lines are on categories, so Repair cannot set it',
    'category-line-many-lines': 'more than one account or category line, so Repair cannot set it',
};

/** The words after an unfit-amount line that say why Repair cannot set it, or null. */
export function unfitReasonText(item: UnfitAmountAdvisory): string | null {
    return (item.reason && UNFIT_REASON_TEXT[item.reason]) || null;
}

/**
 * Where one line of "Amounts with more decimals than their currency" (ADR-0114 D15) links:
 * to where its figure is edited. The figure itself is not sent, so the line names only where
 * it lives. A category line the Category amounts repair leaves is listed here too, by the
 * transaction (or reminder) it is on, and the list gives its reason after the link.
 *
 * - `register`: the register at the transaction (in its Hidden view, for a hidden one); with
 *   no header to focus, the register alone.
 * - `account-editor`: the account's editor, for an opening balance or a loan's terms.
 * - `budget`: the budget at the target's month (`YYYY-MM`), or the budget with no month.
 * - `reminder`: the Reminders page, at the reminder where one is named.
 * - `plain`: no link.
 */
export type UnfitTarget =
    | { kind: 'register'; text: string; accountId: string; search: { focus?: string; status?: 'hidden' } }
    | { kind: 'account-editor'; text: string; accountId: string }
    | { kind: 'budget'; text: string; month: string | null }
    | { kind: 'reminder'; text: string; search: { reminder?: string } }
    | { kind: 'plain'; text: string };

export function unfitTarget(item: UnfitAmountAdvisory): UnfitTarget {
    switch (item.kind) {
        case 'transaction': {
            const text = [item.account, item.date ? formatLedgerDate(item.date) : null, item.payee ?? null]
                .filter((part): part is string => part !== null && part !== '')
                .join(' · ');
            return {
                kind: 'register',
                text,
                accountId: item.accountId,
                search: item.headerId
                    ? { focus: item.headerId, ...(item.hidden === true ? { status: 'hidden' as const } : {}) }
                    : {},
            };
        }
        case 'opening_balance':
        case 'loan_terms':
            return {
                kind: 'account-editor',
                accountId: item.accountId,
                text: `${item.account} · ${item.kind === 'opening_balance' ? 'opening balance' : 'loan terms'}`,
            };
        case 'budget_target': {
            // The month as its first day, `YYYY-MM-DD`; the budget is opened at `YYYY-MM`.
            const month = item.month ? /^(\d{4})-(\d{2})/.exec(item.month) : null;
            return month
                ? {
                    kind: 'budget',
                    month: `${month[1]}-${month[2]}`,
                    text: `${item.account} · ${monthLabel(Number(month[1]), Number(month[2]))} target`,
                }
                : { kind: 'budget', month: null, text: item.account };
        }
        case 'reminder':
            return {
                kind: 'reminder',
                text: `${item.payee || item.account} · reminder`,
                search: item.reminderId ? { reminder: item.reminderId } : {},
            };
        default:
            return { kind: 'plain', text: item.account };
    }
}
