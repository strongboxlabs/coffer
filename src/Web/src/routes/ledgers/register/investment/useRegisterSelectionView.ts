import { useMemo } from 'react';

import type { RegisterFilterArgs } from '@/lib/api/register';
import type { DisplayRow } from '@/lib/splitCollapse';
import type { InvestmentRow, RegisterRow } from '@/lib/types';
import { useSelection } from '@/lib/useSelection';

import { bulkDeleteTitle } from '../shell/bulkRefusals';
import { toSelectionStatusFilter, type StatusFilter } from '../shell/registerStatus';
import { selectionFooterCounts } from '../shell/selectionFooterCounts';
import {
    orderedHeaderIds,
    selectedCountOf,
    selectedSumOf,
    selectionIncludesReadOnlyRow,
    visibleRowsForSelection,
    type RegisterSelectionRules,
} from './registerModel';

export interface UseRegisterSelectionViewArgs<R extends RegisterRow = InvestmentRow> {
    ledgerId: string;
    accountId: string;
    statusFilter: StatusFilter;
    filter: RegisterFilterArgs;
    /** The rows the list shows, in order. */
    displayRows: readonly DisplayRow<R>[];
    /** The account's currency; null until the account list has it. */
    currency: string | null;
}

/**
 * A register that is not the investment one says which explicit selections include a
 * read-only row and what Delete's title is (`RegisterSelectionRules`); the investment
 * register's are the default.
 */
type RulesArg<R extends RegisterRow> = [R] extends [InvestmentRow]
    ? { rules?: RegisterSelectionRules<R> }
    : { rules: RegisterSelectionRules<R> };

const INVESTMENT_RULES: RegisterSelectionRules<InvestmentRow> = {
    selectionIncludesReadOnlyRow,
    deleteTitle: bulkDeleteTitle,
};

/**
 * The register's selection, and what the bulk bar shows of it: the counts, the Σ and its
 * currency, whether a read-only row is among the selected, and the header checkbox's
 * state. The model decides each (registerModel), this holds the selection they read and
 * memoises the answers, so the desktop's footer and any other bar over the same register
 * print the same figures. Any register's rows: the investment and the bank register read
 * one view, each saying only what it refuses (`rules`).
 *
 * The selection is the shared `useSelection` (ADR-0024): explicit or all-mode, with the
 * debounced server summary. The active status view and filter are threaded in so an
 * all-mode select-all covers exactly what is shown, and a change of either clears it.
 */
export function useRegisterSelectionView<R extends RegisterRow = InvestmentRow>({
    ledgerId,
    accountId,
    statusFilter,
    filter,
    displayRows,
    currency,
    rules,
}: UseRegisterSelectionViewArgs<R> & RulesArg<R>) {
    const { selectionIncludesReadOnlyRow: includesReadOnlyRow, deleteTitle } =
        (rules ?? INVESTMENT_RULES) as RegisterSelectionRules<R>;
    const selection = useSelection({
        ledgerId,
        accountId,
        // The server-side selection filter mirrors every register tab,
        // including "Needs review" (resolved via txn_headers.needs_review),
        // so an 'all'-mode select-all honors exactly the active filter.
        statusFilter: toSelectionStatusFilter(statusFilter),
        // Non-status filter/search dims (mig 164) so an 'all'-mode select-all
        // covers exactly the filtered set, not the whole account.
        filter,
    });

    // Header ids of the selectable rows in display order — powers shift-click
    // range selection (useSelection.extendSelectionTo).
    const headerIdsInOrder = useMemo(() => orderedHeaderIds(displayRows), [displayRows]);

    // Header select-all + per-row selection predicates run over the
    // VISIBLE display rows (the user-facing collapsed list), each with
    // its `createdAt` (registerModel's visibleRowsForSelection).
    const selectableRows = useMemo(() => visibleRowsForSelection(displayRows), [displayRows]);
    const allVisibleSelected = selection.isAllVisibleSelected(selectableRows);
    const someVisibleSelected = selection.isSomeVisibleSelected(selectableRows);

    // The rows a bulk change acts on, for the delete and move confirmations
    // — defer to the server summary when present; fall back to the explicit
    // ids count while the debounced summary query is still in flight. Same
    // fallback as bank.
    const selectedCount = selectedCountOf(selection.selection, selection.summary);
    // A real account's Σ is native, in the currency the summary names (ADR-0114 D7).
    const { sum: selectedSum, currency: selectedSumCurrency } =
        selectedSumOf(selection.summary, currency);
    // Footer count: every selected row, read-only rows included, with the
    // read-only part named beside it ("N selected · M read-only").
    const footerCounts = useMemo(
        () => selectionFooterCounts(
            selection.selection,
            selection.summary,
            selection.isSummaryCurrent,
            displayRows,
        ),
        [selection.selection, selection.summary, selection.isSummaryCurrent, displayRows],
    );

    // Read-only rows (the register's selectionIncludesReadOnlyRow): an
    // explicit selection that includes one is refused by every bulk write.
    const selectionHasReadOnly = useMemo(
        () => includesReadOnlyRow(selection.selection, displayRows),
        [includesReadOnlyRow, selection.selection, displayRows],
    );

    // Disabled only when an explicit selection includes a read-only
    // row. 'all'-mode is now allowed: the server restricts all-mode
    // bulk ops to headers with a row this register can edit, so it can
    // never touch a row shown read-only here. The typed-confirm
    // dialog still guards large all-mode deletes.
    const bulkDeleteDisabled = selectionHasReadOnly;
    const bulkDeleteDisabledTitle = deleteTitle(selectionHasReadOnly);

    return {
        selection,
        headerIdsInOrder,
        selectableRows,
        allVisibleSelected,
        someVisibleSelected,
        selectedCount,
        selectedSum,
        selectedSumCurrency,
        footerCounts,
        selectionHasReadOnly,
        bulkDeleteDisabled,
        bulkDeleteDisabledTitle,
    };
}

export type RegisterSelectionView = ReturnType<typeof useRegisterSelectionView>;
