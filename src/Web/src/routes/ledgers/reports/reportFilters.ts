import { formatCurrency } from '@/lib/money';
import type { AccountSummary, TagDto } from '@/lib/types';
import type { SecuritySummary } from '@/lib/types/security';
import type { ReportSpec, ReportTaxTreatment } from '@/types/report';

/**
 * A report's filters (ADR-0104): what they are called, how many are on, and the
 * names their ids stand for. The Filter popover, its chips, the describer and the
 * empty state all read them from here, so one filter cannot be named two ways.
 *
 * Within one filter any value matches; across filters every one must hold.
 */

/** What the names of a spec's ids are looked up in. Each is undefined until it is read. */
export interface SpecNames {
    /** Every account and category in the ledger, closed and inactive ones included. */
    readonly accounts?: readonly AccountSummary[];
    readonly tags?: readonly TagDto[];
    /**
     * The currency an amount bound prints in: the ledger's when every account that
     * holds money is in it. Null when the ledger holds several, since a bound is
     * compared with each transaction in its own currency and no one symbol is right.
     */
    readonly amountCurrency?: string | null;
    /** The ledger's securities, inactive ones included: what a security filter names (ADR-0118). */
    readonly securities?: readonly Pick<SecuritySummary, 'id' | 'name' | 'ticker'>[];
}

/**
 * One filter of the popover, in the popover's order; a chip clears one of these whole.
 * Securities and tax treatments are the investment reports' (ADR-0118); they come
 * after the accounts in the popover, and no aggregation or
 * Transactions spec carries them.
 */
export type FilterDim = 'accounts' | 'securities' | 'taxTreatments' | 'categories' | 'payees' | 'tags' | 'amount' | 'text' | 'cleared';

export const FILTER_DIMS: readonly FilterDim[] = [
    'accounts', 'securities', 'taxTreatments', 'categories', 'payees', 'tags', 'amount', 'text', 'cleared',
];

/** The spec keys each filter is made of, which clearing it removes. */
const DIM_KEYS: Readonly<Record<FilterDim, readonly (keyof ReportSpec)[]>> = {
    accounts: ['accountIds'],
    securities: ['securityIds'],
    taxTreatments: ['taxTreatments'],
    categories: ['categoryIds'],
    payees: ['payees', 'noPayee'],
    tags: ['tagIds', 'untagged'],
    amount: ['minAmount', 'maxAmount'],
    text: ['text'],
    cleared: ['cleared'],
};

/**
 * The tax treatments, in the order every list of them takes (ADR-0066), and what the
 * Filter popover, its chips and Capital gains' rows call each. Not set is an account
 * whose treatment was never given: never read as Taxable.
 */
export const TAX_TREATMENTS: readonly ReportTaxTreatment[] = ['Taxable', 'TaxDeferred', 'TaxFree', 'Other', 'NotSet'];

export const TAX_TREATMENT_LABELS: Readonly<Record<ReportTaxTreatment, string>> = {
    Taxable: 'Taxable',
    TaxDeferred: 'Tax-deferred',
    TaxFree: 'Tax-free',
    Other: 'Other',
    NotSet: 'Not set',
};

/** A set of treatments in the list's order, whatever order they were picked in. */
export function inTreatmentOrder(values: readonly ReportTaxTreatment[]): ReportTaxTreatment[] {
    return TAX_TREATMENTS.filter((t) => values.includes(t));
}

/** Whether a filter is on. */
export function isFilterOn(spec: ReportSpec, dim: FilterDim): boolean {
    switch (dim) {
        case 'accounts': return (spec.accountIds?.length ?? 0) > 0;
        case 'securities': return (spec.securityIds?.length ?? 0) > 0;
        case 'taxTreatments': return (spec.taxTreatments?.length ?? 0) > 0;
        case 'categories': return (spec.categoryIds?.length ?? 0) > 0;
        case 'payees': return (spec.payees?.length ?? 0) > 0 || spec.noPayee === true;
        case 'tags': return (spec.tagIds?.length ?? 0) > 0 || spec.untagged === true;
        case 'amount': return spec.minAmount !== undefined || spec.maxAmount !== undefined;
        case 'text': return Boolean(spec.text);
        case 'cleared': return spec.cleared !== undefined;
    }
}

/** How many filters are on: the "Filter · N" count and the popover's footer. */
export function activeFilterCount(spec: ReportSpec): number {
    return FILTER_DIMS.filter((d) => isFilterOn(spec, d)).length;
}

/** The patch that turns one filter off. */
export function clearFilter(dim: FilterDim): Partial<ReportSpec> {
    return Object.fromEntries(DIM_KEYS[dim].map((k) => [k, undefined])) as Partial<ReportSpec>;
}

/** The patch that turns every filter off, and leaves everything else as it is. */
export function clearAllFilters(): Partial<ReportSpec> {
    return Object.assign({}, ...FILTER_DIMS.map(clearFilter)) as Partial<ReportSpec>;
}

/**
 * A category's names from the top down: `['Parent', 'Child']`. Walks the
 * parent chain, guarded against a cycle a corrupt import could leave.
 */
export function categoryPath(id: string, byId: ReadonlyMap<string, AccountSummary>): string[] | undefined {
    const parts: string[] = [];
    const seen = new Set<string>();
    let at = byId.get(id);
    if (at === undefined) return undefined;
    while (at !== undefined && !seen.has(at.id)) {
        seen.add(at.id);
        parts.unshift(at.name);
        at = at.parentId === null ? undefined : byId.get(at.parentId);
    }
    return parts;
}

/**
 * A list filter's ids against what names them: UNREAD while the names have not
 * arrived (the filter is applied all the same, so it is still said, without
 * names), else the names found and how many ids name nothing any more. A gone id
 * is one the ledger no longer has: a deleted category or account, or a link that
 * carries any id. A merge rewrites saved filters to the survivor, so it leaves none.
 */
export type ResolvedIds =
    | { readonly state: 'unread'; readonly count: number }
    | { readonly state: 'read'; readonly names: readonly string[]; readonly gone: number };

export function resolveIds(
    ids: readonly string[] | undefined,
    nameOf: ((id: string) => string | undefined) | undefined,
): ResolvedIds | null {
    if (ids === undefined || ids.length === 0) return null;
    if (nameOf === undefined) return { state: 'unread', count: ids.length };
    const names: string[] = [];
    let gone = 0;
    for (const id of ids) {
        const name = nameOf(id);
        if (name === undefined) gone++;
        else names.push(name);
    }
    return { state: 'read', names, gone };
}

/** Each filter's name lookups over what has been read. */
export function namers(names: SpecNames) {
    const byId = names.accounts ? new Map(names.accounts.map((a) => [a.id, a])) : undefined;
    const tagById = names.tags ? new Map(names.tags.map((t) => [t.id, t.name])) : undefined;
    const securityById = names.securities ? new Map(names.securities.map((s) => [s.id, s.name])) : undefined;
    return {
        /** A security by its name. */
        security: securityById && ((id: string) => securityById.get(id)),
        /** A real account by its name. */
        account: byId && ((id: string) => {
            const a = byId.get(id);
            return a !== undefined && a.accountType !== 'category' ? a.name : undefined;
        }),
        /** A category by its whole path, top level first. */
        categoryPath: byId && ((id: string) => {
            const a = byId.get(id);
            return a !== undefined && a.accountType === 'category' ? categoryPath(id, byId) : undefined;
        }),
        tag: tagById && ((id: string) => tagById.get(id)),
    };
}

/** A bound as the report prints it: in the ledger's currency, or bare when it holds several. */
export function amountText(n: number, currency: string | null | undefined): string {
    return currency ? formatCurrency(n, currency) : String(n);
}

/** One active-filter chip: the filter it clears and what it says. */
export interface FilterChip {
    readonly dim: FilterDim;
    readonly label: string;
}

/**
 * The chips for the filters that are on, in the popover's order.
 *
 * A list reads its values whole, in the order they were picked, its caption
 * singular for one and plural for several ("Accounts: Account A, Account B"). A
 * category reads by its whole path, as the register's chip does: the chip
 * is the one place that says which of two same-named categories the report is cut
 * to. An id the ledger no longer has reads "(no longer exists)", never a raw id;
 * while the names are on their way it reads "…".
 */
export function filterChips(spec: ReportSpec, names: SpecNames): FilterChip[] {
    const look = namers(names);
    const chips: FilterChip[] = [];
    const listChip = (dim: FilterDim, one: string, many: string, values: readonly string[]) => {
        if (values.length > 0) chips.push({ dim, label: `${values.length === 1 ? one : many}: ${values.join(', ')}` });
    };
    const shown = (ids: readonly string[] | undefined, nameOf: ((id: string) => string | undefined) | undefined) =>
        (ids ?? []).map((id) => (nameOf === undefined ? '…' : nameOf(id) ?? '(no longer exists)'));

    listChip('accounts', 'Account', 'Accounts', shown(spec.accountIds, look.account));
    listChip('securities', 'Security', 'Securities', shown(spec.securityIds, look.security));
    listChip('taxTreatments', 'Tax treatment', 'Tax treatments',
        inTreatmentOrder(spec.taxTreatments ?? []).map((t) => TAX_TREATMENT_LABELS[t]));
    listChip('categories', 'Category', 'Categories', shown(
        spec.categoryIds,
        look.categoryPath && ((id) => look.categoryPath!(id)?.join('/')),
    ));
    listChip('payees', 'Payee', 'Payees', [
        ...(spec.payees ?? []),
        ...(spec.noPayee ? [NO_PAYEE_LABEL] : []),
    ]);
    listChip('tags', 'Tag', 'Tags', [
        ...shown(spec.tagIds, look.tag),
        ...(spec.untagged ? [UNTAGGED_LABEL] : []),
    ]);
    if (isFilterOn(spec, 'amount')) {
        const cur = names.amountCurrency;
        // As the register's amount chip: the open end is ∞, and no minimum is zero.
        chips.push({
            dim: 'amount',
            label: `Amount: ${amountText(spec.minAmount ?? 0, cur)} – ${spec.maxAmount === undefined ? '∞' : amountText(spec.maxAmount, cur)}`,
        });
    }
    if (spec.text) chips.push({ dim: 'text', label: `"${spec.text}"` });
    if (spec.cleared) chips.push({ dim: 'cleared', label: spec.cleared === 'Cleared' ? 'Cleared' : 'Not cleared' });
    return chips;
}

/** The payee picker's option for transactions with no payee, and how a chip names it. */
export const NO_PAYEE_LABEL = '(no payee)';

/** The tag picker's option for postings with no tag in play, and how a chip names it. */
export const UNTAGGED_LABEL = 'Untagged';

/**
 * Why nothing can match, when a filter names only things the ledger no longer has:
 * its every value is gone and nothing else in it can match (Untagged, "(no payee)"),
 * so no range shows anything and widening one is no advice. Null otherwise.
 */
export function goneFilterMessage(spec: ReportSpec, names: SpecNames): string | null {
    const look = namers(names);
    const check: [ResolvedIds | null, string, string, boolean][] = [
        [resolveIds(spec.accountIds, look.account), 'account', 'accounts', false],
        [resolveIds(spec.securityIds, look.security), 'security', 'securities', false],
        [resolveIds(spec.categoryIds, look.categoryPath && ((id) => look.categoryPath!(id)?.join('/'))), 'category', 'categories', false],
        [resolveIds(spec.tagIds, look.tag), 'tag', 'tags', spec.untagged === true],
    ];
    for (const [resolved, one, many, alternative] of check) {
        if (resolved?.state !== 'read' || resolved.names.length > 0 || alternative) continue;
        return resolved.gone === 1
            ? `Nothing matches: the ${one} this report is filtered on no longer exists.`
            : `Nothing matches: the ${many} this report is filtered on no longer exist.`;
    }
    return null;
}

/**
 * The currency an amount bound prints in (SpecNames.amountCurrency): the ledger's,
 * when every account that holds money is in it; null when the ledger holds several
 * or before either is known. A category holds no money of its own, so its currency
 * does not count (as the ledger's conversion note reads them).
 */
export function amountCurrencyOf(
    reporting: string | undefined,
    accounts: readonly AccountSummary[] | undefined,
): string | null {
    if (reporting === undefined || accounts === undefined) return null;
    return accounts.every((a) => a.accountType === 'category' || a.currencyCode === reporting) ? reporting : null;
}

/** Whether the ledger's accounts hold more than one currency: the amount filter then says how it compares. */
export function ledgerHasSeveralCurrencies(
    reporting: string | undefined,
    accounts: readonly AccountSummary[] | undefined,
): boolean {
    if (reporting === undefined || accounts === undefined) return false;
    return amountCurrencyOf(reporting, accounts) === null;
}
