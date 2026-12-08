import { ACCOUNT_TYPE_ORDER, accountTypeLabel } from '@/components/register/accountTypeOrder';
import type { CheckListOption } from '@/components/ui/checkListModel';
import type { AccountSummary, PayeeSuggestion, TagDto } from '@/lib/types';
import type { SecuritySummary } from '@/lib/types/security';

import { NO_PAYEE_LABEL, UNTAGGED_LABEL, categoryPath } from './reportFilters';

/**
 * The rows the Filter popover's lists offer (CheckList), one builder per filter. Each
 * returns the options in the order they are listed; the host memoises them.
 */

/** The accounts the Accounts field offers. `real` and `all` are every real account; `brokerages` the investment ones. */
export type ReportAccountScope = 'all' | 'real' | 'brokerages';

/**
 * Whether an account is one a report can cover: a real account the money moved in,
 * never a category or a Holdings sibling (the system's own); the investment reports
 * cover brokerages only.
 */
export function inScope(a: AccountSummary, scope: ReportAccountScope): boolean {
    if (a.accountType === 'category' || a.isSystem) return false;
    return scope === 'brokerages' ? a.accountType === 'investment' : true;
}

/**
 * The accounts in scope, under their type's heading, closed ones marked "Closed"
 * (ADR-0085: a report reads history, so closed accounts are offered). With `showClosed`
 * off the closed ones are left out, except one already `selected`, which stays listed
 * so it can be seen and taken off.
 */
export function accountOptions(
    accounts: readonly AccountSummary[],
    scope: ReportAccountScope,
    showClosed: boolean,
    selected: readonly string[],
): CheckListOption[] {
    const picked = new Set(selected);
    const listed = accounts.filter((a) => inScope(a, scope) && (showClosed || a.isActive || picked.has(a.id)));
    const known = ACCOUNT_TYPE_ORDER.map(([type]) => type);
    const types = [...known, ...new Set(listed.map((a) => a.accountType).filter((t) => !known.includes(t)))];
    const out: CheckListOption[] = [];
    for (const type of types) {
        const group = listed.filter((a) => a.accountType === type).sort((x, y) => x.name.localeCompare(y.name));
        for (const a of group) {
            out.push({
                id: a.id,
                label: a.name,
                group: accountTypeLabel(type),
                ...(a.isActive ? {} : { detail: 'Closed' }),
            });
        }
    }
    return out;
}

/** The kinds a category belongs to, in the order they are listed, with their headings. */
const CATEGORY_KINDS: readonly [kind: string, heading: string][] = [
    ['income', 'Income'], ['expense', 'Expense'], ['adjustment', 'Adjustment'],
];

/**
 * Every category (the ledger's Uncategorized and inactive ones among them: a report
 * reads history), by its whole path, under its kind, so two "Food" under different
 * parents read apart. A search reads the path. Inactive ones are marked "Inactive";
 * with `showInactive` off they are left out, except one already `selected`, which
 * stays listed so it can be seen and taken off.
 */
export function categoryOptions(
    accounts: readonly AccountSummary[],
    showInactive = true,
    selected: readonly string[] = [],
): CheckListOption[] {
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const picked = new Set(selected);
    const categories = accounts.filter(
        (a) => a.accountType === 'category' && (showInactive || a.isActive || picked.has(a.id)),
    );
    const named = (kindOf: (a: AccountSummary) => boolean, heading: string) => categories
        .filter(kindOf)
        .map((a): CheckListOption => ({
            id: a.id,
            label: (categoryPath(a.id, byId) ?? [a.name]).join('/'),
            group: heading,
            ...(a.isActive ? {} : { detail: 'Inactive' }),
        }))
        .sort((x, y) => x.label.localeCompare(y.label));
    const known = CATEGORY_KINDS.map(([kind]) => kind);
    return [
        ...CATEGORY_KINDS.flatMap(([kind, heading]) => named((a) => a.categoryKind === kind, heading)),
        // Defensive, as the account picker's: a kind this build has no name for.
        ...named((a) => a.categoryKind === null || !known.includes(a.categoryKind), 'Other'),
    ];
}

/** The securities by name, with their ticker beside; a search reads either. */
export function securityOptions(securities: readonly SecuritySummary[]): CheckListOption[] {
    return [...securities]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((s) => ({
            id: s.id,
            label: s.name,
            ...(s.ticker ? { detail: s.ticker, searchText: s.ticker } : {}),
        }));
}

/** The id of the "(no payee)" row: transactions with no payee. A payee's row is `p:` and its name. */
export const NO_PAYEE_ID = 'none';
export const payeeRowId = (name: string) => `p:${name}`;

/**
 * "(no payee)" first, then the payees as the server lists them (the most used first),
 * each with its count. The payee ids hold the name, so a payee literally named
 * "(no payee)" is still that payee.
 */
export function payeeOptions(payees: readonly PayeeSuggestion[]): CheckListOption[] {
    return [
        { id: NO_PAYEE_ID, label: NO_PAYEE_LABEL },
        ...payees.map((p) => ({ id: payeeRowId(p.name), label: p.name, detail: String(p.count) })),
    ];
}

/** The id of the "Untagged" row: postings with no tag. A tag's row is its own id. */
export const UNTAGGED_ID = '__untagged__';

/** "Untagged" first, then the tags by name; the filter keeps a tag's id. */
export function tagOptions(tags: readonly TagDto[]): CheckListOption[] {
    return [
        { id: UNTAGGED_ID, label: UNTAGGED_LABEL },
        ...[...tags].sort((a, b) => a.name.localeCompare(b.name)).map((t) => ({ id: t.id, label: t.name })),
    ];
}
