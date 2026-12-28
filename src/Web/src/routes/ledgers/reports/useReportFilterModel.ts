import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { fetchPayees, fetchSecurities, fetchTags } from '@/lib/api';
import type { CheckListOption } from '@/components/ui/checkListModel';
import type { AccountSummary } from '@/lib/types';
import type { ReportCleared, ReportSpec, ReportTaxTreatment } from '@/types/report';

import {
    NO_PAYEE_ID, UNTAGGED_ID, accountOptions, categoryOptions, payeeOptions, payeeRowId, securityOptions,
    tagOptions, type ReportAccountScope,
} from './reportFilterOptions';
import {
    NO_PAYEE_LABEL, TAX_TREATMENTS, UNTAGGED_LABEL, activeFilterCount, clearAllFilters, inTreatmentOrder, namers,
    type FilterDim,
} from './reportFilters';

/**
 * The report Filter's model (ADR-0104): which postings a report counts, by account,
 * category, payee, tag, amount, text and cleared status, as the reads, the rows of
 * each list, what is ticked, and the patch each change writes. The Filter popover and
 * the phone's filter sheet both read it, so the payees and "(no payee)" row, the tags
 * and "Untagged" row, and the rule that the last tax treatment off is no filter are
 * written once.
 *
 * Each change goes to `onChange` as a patch of the spec it was given. The popover hands
 * it the report's own patch (the report answers as the filter is built); the phone
 * hands it a draft's, and writes the draft once on Done.
 *
 * A report of its own kind (ADR-0118) shows only the fields its endpoint reads
 * (`fields`) and offers only the accounts it can cover (`accountScope`). What a field
 * reads (tags, payees, securities) is read only when the field is shown.
 */

/** A field of the Filter: a filter (reportFilters' FilterDim) the report reads. */
export type ReportFilterField = FilterDim;

/** PR 1's fields: the aggregation's and the Transactions report's filters. */
export const PR1_FIELDS: readonly ReportFilterField[] = ['accounts', 'categories', 'payees', 'tags', 'amount', 'text', 'cleared'];

/** The Cleared choices, in the order the control lists them. */
export const CLEARED_CHOICES: readonly { readonly value: 'All' | ReportCleared; readonly label: string }[] = [
    { value: 'All', label: 'All' },
    { value: 'Cleared', label: 'Cleared' },
    { value: 'NotCleared', label: 'Not cleared' },
];

/**
 * The most text the server reads (ReportsEndpoints.MaxSpecTextLength); it refuses a
 * longer one. Both count UTF-16 code units, and the text is trimmed before it is
 * sent, so what the field holds is never refused.
 */
export const MAX_FILTER_TEXT_LENGTH = 500;

/** What the Text field's placeholder says. */
export const FILTER_TEXT_PLACEHOLDER = 'Payee, memo, check #, category or tag';

/** What a list says of itself: its rows, what is ticked, the pills for it, and how each change is written. */
export interface FilterListModel {
    readonly rows: readonly CheckListOption[];
    readonly selected: readonly string[];
    /** Writes the exact list of ticked ids. */
    readonly select: (ids: readonly string[]) => void;
    /** What is ticked, by name: "…" while names are on their way, never "gone" before anything has been read. */
    readonly pills: readonly { readonly key: string; readonly name: string }[];
    /** Takes one pill's value off. */
    readonly removePill: (key: string) => void;
    /** What the list says when it has no row: "No matches" once read, "Loading…" before. */
    readonly emptyText: string;
}

const NONE_KEY = 'none';

export interface ReportFilterModelArgs {
    ledgerId: string;
    spec: ReportSpec;
    onChange: (patch: Partial<ReportSpec>) => void;
    /** Every account and category in the ledger, closed ones included (ADR-0085). */
    accounts: readonly AccountSummary[] | undefined;
    /** The fields the report reads; absent is PR 1's set. */
    fields?: readonly ReportFilterField[];
    /** The accounts the Accounts field offers; absent is PR 1's (every real account). */
    accountScope?: ReportAccountScope;
}

const list = <T,>(values: readonly T[]): T[] | undefined => (values.length > 0 ? [...values] : undefined);

/** An amount bound as the spec keeps it: a magnitude, or none for an empty or unreadable field. */
export function amountBound(text: string): number | undefined {
    const n = Number(text);
    return text.trim() === '' || Number.isNaN(n) ? undefined : Math.abs(n);
}

/** The patch typed text writes: trimmed, and none for text that is only spaces. */
export const filterTextPatch = (text: string): Partial<ReportSpec> => ({ text: text.trim() === '' ? undefined : text.trim() });

export function useReportFilterModel({
    ledgerId, spec, onChange, accounts, fields = PR1_FIELDS, accountScope = 'all',
}: ReportFilterModelArgs) {
    const shows = (field: ReportFilterField) => fields.includes(field);
    // Read when the filter opens, under the keys every tag, payee and security list
    // shares, and only for a field it shows.
    const tagsQuery = useQuery({ queryKey: ['tags', ledgerId], queryFn: () => fetchTags(ledgerId), enabled: shows('tags') });
    const payeesQuery = useQuery({ queryKey: ['payees', ledgerId], queryFn: () => fetchPayees(ledgerId), enabled: shows('payees') });
    const securitiesQuery = useQuery({
        queryKey: ['securities', ledgerId],
        queryFn: () => fetchSecurities(ledgerId),
        enabled: shows('securities'),
    });
    const tags = tagsQuery.data;
    const look = namers({ accounts, tags, securities: securitiesQuery.data });
    // A pill's name: "…" while the names are on their way, never "gone" before
    // anything has been read (as the chips say it, filterChips).
    const named = (name: ((id: string) => string | undefined) | undefined, id: string) =>
        name === undefined ? '…' : name(id) ?? '(no longer exists)';
    const loading = (read: boolean) => (read ? 'No matches' : 'Loading…');

    const accountIds = spec.accountIds ?? [];
    const securityIds = spec.securityIds ?? [];
    const treatments = spec.taxTreatments ?? [];
    const categoryIds = spec.categoryIds ?? [];
    const payees = spec.payees ?? [];
    const tagIds = spec.tagIds ?? [];

    // The rows of each list, built when what they read changes, not on every
    // change of the spec: a ledger's payees run to thousands.
    const [showClosed, setShowClosed] = useState(true);
    const accountRows = useMemo(
        () => accountOptions(accounts ?? [], accountScope, showClosed, spec.accountIds ?? []),
        [accounts, accountScope, showClosed, spec.accountIds],
    );
    const [showInactive, setShowInactive] = useState(true);
    const categoryRows = useMemo(
        () => categoryOptions(accounts ?? [], showInactive, spec.categoryIds ?? []),
        [accounts, showInactive, spec.categoryIds],
    );
    const securityRows = useMemo(() => securityOptions(securitiesQuery.data ?? []), [securitiesQuery.data]);
    const payeeRows = useMemo(() => payeeOptions(payeesQuery.data ?? []), [payeesQuery.data]);
    const tagRows = useMemo(() => tagOptions(tags ?? []), [tags]);
    const payeeSelected = useMemo(
        () => [...(spec.payees ?? []).map(payeeRowId), ...(spec.noPayee ? [NO_PAYEE_ID] : [])],
        [spec.payees, spec.noPayee],
    );
    const tagSelected = useMemo(
        () => [...(spec.tagIds ?? []), ...(spec.untagged ? [UNTAGGED_ID] : [])],
        [spec.tagIds, spec.untagged],
    );

    const accountsList: FilterListModel = {
        rows: accountRows,
        selected: accountIds,
        select: (ids) => onChange({ accountIds: list(ids) }),
        pills: accountIds.map((v) => ({ key: v, name: named(look.account, v) })),
        removePill: (v) => onChange({ accountIds: list(accountIds.filter((x) => x !== v)) }),
        emptyText: loading(accounts !== undefined),
    };
    const securitiesList: FilterListModel = {
        rows: securityRows,
        selected: securityIds,
        select: (ids) => onChange({ securityIds: list(ids) }),
        pills: securityIds.map((v) => ({ key: v, name: named(look.security, v) })),
        removePill: (v) => onChange({ securityIds: list(securityIds.filter((x) => x !== v)) }),
        emptyText: loading(securitiesQuery.data !== undefined),
    };
    const categoriesList: FilterListModel = {
        rows: categoryRows,
        selected: categoryIds,
        select: (ids) => onChange({ categoryIds: list(ids) }),
        pills: categoryIds.map((v) => ({
            key: v,
            name: named(look.categoryPath && ((id) => look.categoryPath!(id)?.join('/')), v),
        })),
        removePill: (v) => onChange({ categoryIds: list(categoryIds.filter((x) => x !== v)) }),
        emptyText: loading(accounts !== undefined),
    };
    const payeesList: FilterListModel = {
        rows: payeeRows,
        selected: payeeSelected,
        // A payee's row id holds its name, so a payee literally named "(no payee)" is still that payee.
        select: (ids) => onChange({
            payees: list(ids.filter((id) => id !== NO_PAYEE_ID).map((id) => id.slice(2))),
            noPayee: ids.includes(NO_PAYEE_ID) ? true : undefined,
        }),
        pills: [
            ...payees.map((p) => ({ key: `p:${p}`, name: p })),
            ...(spec.noPayee ? [{ key: NONE_KEY, name: NO_PAYEE_LABEL }] : []),
        ],
        removePill: (key) => onChange(key === NONE_KEY
            ? { noPayee: undefined }
            : { payees: list(payees.filter((p) => `p:${p}` !== key)) }),
        emptyText: loading(payeesQuery.data !== undefined),
    };
    const tagsList: FilterListModel = {
        rows: tagRows,
        selected: tagSelected,
        // A row is a tag's id, which is what the spec keeps.
        select: (ids) => onChange({
            tagIds: list(ids.filter((id) => id !== UNTAGGED_ID)),
            untagged: ids.includes(UNTAGGED_ID) ? true : undefined,
        }),
        pills: [
            ...tagIds.map((v) => ({ key: v, name: named(look.tag, v) })),
            ...(spec.untagged ? [{ key: UNTAGGED_ID, name: UNTAGGED_LABEL }] : []),
        ],
        removePill: (key) => onChange(key === UNTAGGED_ID
            ? { untagged: undefined }
            : { tagIds: list(tagIds.filter((x) => x !== key)) }),
        emptyText: loading(tags !== undefined),
    };

    return {
        shows,
        accounts: { ...accountsList, showClosed, setShowClosed },
        securities: securitiesList,
        categories: { ...categoriesList, showInactive, setShowInactive },
        payees: payeesList,
        tags: tagsList,
        /** Every treatment ticked is a list of all five, never no filter; the last one off is no filter, never an empty list that matches nothing. */
        taxTreatments: {
            selected: treatments,
            selectAll: () => onChange({ taxTreatments: [...TAX_TREATMENTS] }),
            clear: () => onChange({ taxTreatments: undefined }),
            /** Ticks or unticks one, kept in the list's order. */
            set: (t: ReportTaxTreatment, on: boolean) => onChange({
                taxTreatments: list(inTreatmentOrder(on ? [...treatments, t] : treatments.filter((x) => x !== t))),
            }),
        },
        amount: {
            min: spec.minAmount ?? '',
            max: spec.maxAmount ?? '',
            setMin: (text: string) => onChange({ minAmount: amountBound(text) }),
            setMax: (text: string) => onChange({ maxAmount: amountBound(text) }),
        },
        textPatch: filterTextPatch,
        cleared: {
            value: (spec.cleared ?? 'All') as 'All' | ReportCleared,
            set: (v: 'All' | ReportCleared) => onChange({ cleared: v === 'All' ? undefined : v }),
        },
        /** How many filters are on. */
        count: activeFilterCount(spec),
        /** Turns every filter off, and leaves everything else as it is. */
        clearAll: () => onChange(clearAllFilters()),
    };
}
