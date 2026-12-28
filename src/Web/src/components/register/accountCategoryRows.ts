import type { AccountSummary, FrequentCounterpartiesResponse } from '@/lib/types';
import { ACCOUNT_TYPE_ORDER, accountTypeLabel } from './accountTypeOrder';
import {
    buildCategoryTreeRows,
    categoryPathMatches,
    categoryPathSegments,
} from './categoryPickerRows';

/**
 * The row model behind every account/category list (the desktop combobox and
 * the phone sheet): headers and selectable items, in one order, built from the
 * caller's eligible accounts. Pure and framework-free, so the two renderings
 * cannot disagree about grouping, de-duplication or filtering.
 */

/** Which kinds of entry a list shows. */
export type AccountCategoryDomain = 'all' | 'accounts' | 'categories';

export type AccountCategoryRow =
    | { kind: 'header'; key: string; label: string }
    | {
          kind: 'item';
          key: string;
          account: AccountSummary;
          // A short right-aligned tag (account type, or category kind) for
          // FLAT rows: Frequent + accounts. Null on category tree rows, where
          // the indentation + Income/Expense header already convey context.
          qualifier: string | null;
          // Indent level for category tree rows (0 = root); 0 for flat rows.
          depth: number;
      };

/**
 * KIND ONLY for categories. `Expense · ImmediateParent` would be the one-hop
 * half of an answer: it disambiguates two "Food" under different parents only
 * when the tree is two deep, and says nothing at three. The full chain lives in
 * the label, so repeating the parent here would print it twice and spend the
 * width the path needs.
 *
 * The kind stays, and is the point of the qualifier: ADR-0017 makes kind
 * DISCLOSED rather than enforced (pickers no longer filter by it), so it has
 * to be legible at the moment of choosing.
 */
export function accountCategoryQualifier(a: AccountSummary): string {
    if (a.accountType === 'category') {
        return a.categoryKind === 'income' ? 'Income'
            : a.categoryKind === 'expense' ? 'Expense'
            : a.categoryKind === 'adjustment' ? 'Adjustment'
            : 'Category';
    }
    return accountTypeLabel(a.accountType);
}

/**
 * A row's name, split where its ancestry has to be said in words: the row's own position
 * does not already convey it. That is exactly when the rendered depth HIDES the real
 * ancestry (`depth === 0` on a category that has a parent), which covers the pinned
 * Frequent group (flat on purpose) and a category whose parent fell out of the eligible set
 * and was re-parented to the forest root. Genuine tree rows keep the bare leaf: the
 * indentation is the answer there.
 *
 * `ancestors` is null when the name stands alone. The leaf is the category's own name,
 * which may hold the separator itself, so the path is cut where that name begins, never at
 * its last "/". Both pickers (the desktop's list and the phone's sheet) draw it.
 */
export function accountRowLabelParts(
    account: AccountSummary,
    depth: number,
    path: string,
): { ancestors: string | null; leaf: string } {
    const leaf = account.name;
    const ancestryHidden = account.accountType === 'category' && depth === 0 && account.parentId !== null;
    if (!ancestryHidden) return { ancestors: null, leaf };
    const ancestors = path.length > leaf.length && path.endsWith(`/${leaf}`)
        ? path.slice(0, path.length - leaf.length)
        : '';
    return { ancestors, leaf };
}

export interface BuildAccountCategoryRowsArgs {
    /** The entries the caller allows picking (already filtered by eligibility). */
    eligible: readonly AccountSummary[];
    /** Every account in the ledger, for category parent chains. */
    byId: ReadonlyMap<string, AccountSummary>;
    /** The source account's most-used counterparties, pinned first. */
    frequent?: FrequentCounterpartiesResponse | null;
    domain: AccountCategoryDomain;
    /** The text narrowing the list ('' lists everything). */
    filterText: string;
}

/**
 * Frequent (pinned, flat) -> account-type groups (flat) -> category kind
 * groups (root-first tree). Path-aware for categories (`Bills/El`, a trailing
 * slash lists a subtree, a plain term matches any component); plain name
 * substring for real accounts. A pinned account is not repeated in its type
 * group; a pinned category still appears in its tree so the hierarchy stays
 * intact.
 */
export function buildAccountCategoryRows({
    eligible,
    byId,
    frequent,
    domain,
    filterText,
}: BuildAccountCategoryRowsArgs): AccountCategoryRow[] {
    const matches = (a: AccountSummary): boolean => {
        if (a.accountType === 'category') {
            return categoryPathMatches(categoryPathSegments(a, byId), filterText);
        }
        const q = filterText.trim().toLowerCase();
        if (q.length === 0) return true;
        return a.name.toLowerCase().includes(q);
    };

    const out: AccountCategoryRow[] = [];
    const seenAccounts = new Set<string>();

    const wantAccounts = domain !== 'categories';
    const wantCategories = domain !== 'accounts';

    const eligibleById = new Map(eligible.map((a) => [a.id, a]));

    // --- Frequent (pinned, flat) ---
    const freqIds: string[] = [];
    if (frequent) {
        if (wantAccounts) freqIds.push(...frequent.accounts.map((f) => f.id));
        if (wantCategories) freqIds.push(...frequent.categories.map((f) => f.id));
    }
    const freqSeen = new Set<string>();
    const freqItems = freqIds
        .map((id) => eligibleById.get(id))
        .filter((a): a is AccountSummary => a !== undefined && matches(a));
    if (freqItems.length > 0) {
        out.push({ kind: 'header', key: 'h:frequent', label: 'Frequent' });
        for (const a of freqItems) {
            if (freqSeen.has(a.id)) continue;
            freqSeen.add(a.id);
            if (a.accountType !== 'category') seenAccounts.add(a.id);
            out.push({
                kind: 'item',
                key: `freq:${a.id}`,
                account: a,
                qualifier: accountCategoryQualifier(a),
                depth: 0,
            });
        }
    }

    // --- Accounts, grouped by type (flat) ---
    if (wantAccounts) {
        for (const [type, typeLabel] of ACCOUNT_TYPE_ORDER) {
            const group = eligible
                .filter((a) => a.accountType === type && !seenAccounts.has(a.id) && matches(a))
                .sort((x, y) => x.name.localeCompare(y.name));
            if (group.length === 0) continue;
            out.push({ kind: 'header', key: `h:acct:${type}`, label: typeLabel });
            for (const a of group) {
                out.push({
                    kind: 'item',
                    key: `acct:${a.id}`,
                    account: a,
                    qualifier: accountCategoryQualifier(a),
                    depth: 0,
                });
            }
        }
    }

    // --- Categories, as a root-first tree per kind ---
    if (wantCategories) {
        const pushTree = (kindCats: AccountSummary[], key: string, label: string) => {
            const treeRows = buildCategoryTreeRows(kindCats, byId, filterText);
            if (treeRows.length === 0) return;
            out.push({ kind: 'header', key, label });
            for (const tr of treeRows) {
                out.push({
                    kind: 'item',
                    key: `cat:${tr.account.id}`,
                    account: tr.account,
                    qualifier: null,
                    depth: tr.depth,
                });
            }
        };
        const cats = eligible.filter((a) => a.accountType === 'category');
        pushTree(cats.filter((a) => a.categoryKind === 'income'), 'h:cat:income', 'Income');
        pushTree(cats.filter((a) => a.categoryKind === 'expense'), 'h:cat:expense', 'Expense');
        // Migration 224's third kind, named, rather than left to the catch-all
        // below: there every adjustment category would sit under a heading that
        // names the whole picker rather than the group.
        pushTree(
            cats.filter((a) => a.categoryKind === 'adjustment'),
            'h:cat:adjustment', 'Adjustment',
        );
        // Defensive, and unreachable for valid data:
        // `accounts_category_kind_consistent` makes the kind non-null for every
        // category. Kept for a FOURTH kind arriving before this line does,
        // labelled "Other": whatever lands here is by definition something this
        // build has no name for.
        pushTree(
            cats.filter((a) => a.categoryKind !== 'income'
                && a.categoryKind !== 'expense'
                && a.categoryKind !== 'adjustment'),
            'h:cat:other', 'Other',
        );
    }

    return out;
}
