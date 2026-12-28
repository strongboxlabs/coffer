// The home lists' shared row pieces: the text-action pattern every row with
// actions uses, and the columns of an entry row (Recent transactions and To
// review), so the two lists draw an entry the same way.

import { groupAmount } from '@/lib/splitCollapse';
import type { LedgerEntry, RegisterEntry, RegisterRow } from '@/lib/types';

/** Visible text actions in a row: half strength until the row is hovered or focused,
 *  and always full on a touch screen, where there is no hover, at a 44px target. */
export const ROW_ACTION = 'opacity-50 group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:h-control-44px pointer-coarse:opacity-100';

// An entry row is one line from a container step up: the lead (a status or provenance
// mark and the date), account, payee, category, amount. Below it, two, as Bills' rows go:
// the lead, payee and amount, then the account and category under the payee, so the
// payee keeps its width. The order classes move the pieces between the two layouts;
// the DOM order is the reading order.
//
// The two lists draw the same columns but do not start the one-line form at the same
// width, because their rows do not need the same room (rows.fit.test.ts). Each list has
// its own constants below, and the step is written out in each class string because
// Tailwind reads class names literally. A narrower panel, such as a narrow desktop
// column, draws the two-line form instead of letting the columns wrap in whatever order
// the browser deals them.
//
// The lead is the one piece that does not carry the step.
export const ENTRY_LEAD = 'flex w-fixed-80px shrink-0 items-center gap-3';

// Recent transactions: one line from @xl/panel (576px). The lead, account, category and
// amount are 432px, 512px with the row's padding and gaps. The category column widens to
// 224px at @2xl/panel (672px), where it takes an investment event's action, security and
// chips on one line; the widened row needs 608px. Narrower, the category wraps inside its
// column.
export const RECENT_ROW_PAYEE = 'order-1 min-w-0 flex-1 truncate @xl/panel:order-2';
export const RECENT_ROW_BREAK = 'order-3 h-0 basis-full @xl/panel:hidden';
export const RECENT_ROW_INDENT = 'order-4 w-fixed-80px shrink-0 @xl/panel:hidden';
export const RECENT_ROW_ACCOUNT = 'order-4 min-w-0 truncate text-xs text-text-muted @xl/panel:order-1 @xl/panel:w-fixed-128px @xl/panel:flex-none';
export const RECENT_ROW_CATEGORY = 'order-5 flex min-w-0 flex-col items-start gap-1 @xl/panel:order-3 @xl/panel:w-fixed-128px @xl/panel:flex-none @2xl/panel:w-fixed-224px';
export const RECENT_ROW_AMOUNT = 'order-2 shrink-0 text-right @xl/panel:order-4 @xl/panel:w-fixed-96px';

// To review: one line from @2xl/panel (672px). Its row also carries Review… and the row
// menu, which need 605px at the least with the same columns, so @xl (576px) is too narrow.
//
// The category stays at 128px at every width: at 224px the actions leave the payee too
// narrow to read on a desktop panel, and the payee is what identifies a row to review. A
// category that does not fit is cut, with its full name in the chip's title.
//
// Below the one-line step the category cell is the second line's flexible item: a zero
// basis (flex-1), so it takes what the indent, account and actions leave and its chip
// truncates, instead of wrapping the actions onto a line of their own at a narrow desktop
// panel. From the step, flex-none and the fixed width take over.
export const REVIEW_ROW_PAYEE = 'order-1 min-w-0 flex-1 truncate @2xl/panel:order-2';
export const REVIEW_ROW_BREAK = 'order-3 h-0 basis-full @2xl/panel:hidden';
export const REVIEW_ROW_INDENT = 'order-4 w-fixed-80px shrink-0 @2xl/panel:hidden';
export const REVIEW_ROW_ACCOUNT = 'order-4 min-w-0 truncate text-xs text-text-muted @2xl/panel:order-1 @2xl/panel:w-fixed-128px @2xl/panel:flex-none';
export const REVIEW_ROW_CATEGORY = 'order-5 flex min-w-0 flex-col items-start gap-1 @2xl/panel:order-3 @2xl/panel:w-fixed-128px @2xl/panel:flex-none flex-1';
export const REVIEW_ROW_AMOUNT = 'order-2 shrink-0 text-right @2xl/panel:order-4 @2xl/panel:w-fixed-96px';

// Bills & income's row (BillsWidget.tsx) is one line from a container step up and two below it:
// the date, payee and amount, then the account under the payee with the actions. These are the
// pieces that move between the forms; the step is written out in each class string because
// Tailwind reads class names literally, and rows.fit.test.ts holds it to the width the one-line
// form needs.
//
// The step is @xl (576px): the date, an account at its 160px cap, an amount, Post or skip… and
// the row menu need about 504px with the row's padding and gaps, which leaves the payee 72px or
// more at 576. @2xl would put a 1280px desktop's main column (662px) on the two-line form.
export const BILLS_ROW_AMOUNT = 'order-2 @xl/panel:order-4';
export const BILLS_ROW_BREAK = 'order-3 h-0 basis-full @xl/panel:hidden';
export const BILLS_ROW_INDENT = 'order-4 w-fixed-48px shrink-0 @xl/panel:hidden';
export const BILLS_ROW_ACCOUNT = 'order-4 min-w-0 flex-1 truncate text-xs text-text-muted @xl/panel:order-3 @xl/panel:max-w-fixed-160px @xl/panel:flex-none';

/** The row an entry is drawn from: the row itself, or a split's first line. A
 *  split's lines share the date, payee, status and review flag. */
export function shownRow(entry: RegisterEntry): RegisterRow {
    return entry.kind === 'txn' ? entry.txn : entry.legs[0]!;
}

/** The amount the entry shows on its account: a split's net, or the row's own. Null
 *  for a split whose lines are in more than one currency, which only a category's can
 *  be, and the home lists hold no category's entries (ADR-0114 D7). */
export function shownAmount(entry: RegisterEntry): number | null {
    return entry.kind === 'txn' ? entry.txn.amount : groupAmount(entry.legs);
}

/** An entry's own key within its account's register, with the account: the same
 *  header is an entry on each account a transfer touches. */
export function entryKey({ accountId, entry }: LedgerEntry): string {
    return `${accountId}:${entry.kind === 'txn' ? entry.txn.id : entry.groupId}`;
}
