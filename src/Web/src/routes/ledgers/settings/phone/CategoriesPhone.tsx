import { useMemo, useState, type ReactNode } from 'react';
import { useNavigate, useParams } from '@tanstack/react-router';
import { Scale, TrendingDown, TrendingUp } from 'lucide-react';

import { LedgerConversionNote } from '@/components/LedgerConversionNote';
import { Button } from '@/components/ui/Button';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import { errorMessage } from '@/lib/errorMessage';
import { formatCurrency } from '@/lib/money';
import { usePersistedDisclosure } from '@/lib/usePersistedDisclosure';
import { useLedgerRole } from '@/lib/useLedgerRole';
import type { CategoryNode, RateUnavailable } from '@/lib/types';

import { WindowedList } from '../../phone/useWindowedList';
import { NoRateButton, NoRateSheet } from '../../register/investment/phone/NoRate';
import { DeactivateConfirm } from '../../structure/DeactivateConfirm';
import { PhoneGroupHeading } from '../../structure/phone/PhoneGroupHeading';
import { PhoneListError, PhoneListLoading, PhoneListNoMatches } from '../../structure/phone/PhoneStructureStates';
import { StructurePill } from '../../structure/phone/StructurePill';
import { useStructureScroll } from '../../structure/phone/StructureScroll';
import { StructureSearch } from '../../structure/phone/StructureSearch';
import { transactionCountLabel } from '../../structure/rowStyles';
import { StructureBadge } from '../../structure/StructureRow';
import { ActionError, ListEmpty } from '../../structure/StructureStates';
import { buildForest, flattenForest, type CategoryTreeNode } from '../categoryTree';
import { categoryRowMenu } from '../categoryRowMenu';
import { displayTotal, kindTotal, SECTION_KINDS } from '../categoryTotals';
import { categoryMergeSummaryText } from '../mergeSummary';
import { useCategoriesList } from '../useCategoriesList';
import { useCategoryDialogs } from '../useCategoryDialogs';
import { CategoryCard } from './CategoryCard';
import {
    CategoryCreateSheet, CategoryDeleteSheet, CategoryMergeSheet, CategoryMoveSheet, CategoryRenameSheet,
} from './CategorySheets';

type Kind = (typeof SECTION_KINDS)[number];

/** The three sections, in the desktop's order, with the desktop's words, icons and colours. */
const SECTIONS: ReadonlyArray<{ kind: Kind; label: string; icon: typeof TrendingUp; iconClass: string }> = [
    { kind: 'income', label: 'Income', icon: TrendingUp, iconClass: 'text-state-success' },
    { kind: 'expense', label: 'Expense', icon: TrendingDown, iconClass: 'text-state-danger' },
    { kind: 'adjustment', label: 'Adjustment', icon: Scale, iconClass: 'text-text-muted' },
];

/** What the section headings fold: the one windowed list holding every open section's cards. */
const LIST_ID = 'categories-list';

type Row =
    | { kind: 'section'; section: (typeof SECTIONS)[number]; count: number; expanded: boolean; total: ReactNode }
    | { kind: 'category'; row: CategoryTreeNode };

/**
 * Whether each kind's section is open, kept per ledger in the browser under the desktop's own keys, so a
 * section opened on one layout is open on the other. Collapsed until the reader says otherwise.
 */
function useSectionDisclosures(ledgerId: string) {
    const income = usePersistedDisclosure(`coffer.categories.${ledgerId}.income.expanded`, false);
    const expense = usePersistedDisclosure(`coffer.categories.${ledgerId}.expense.expanded`, false);
    const adjustment = usePersistedDisclosure(`coffer.categories.${ledgerId}.adjustment.expanded`, false);
    return { income, expense, adjustment } satisfies Record<Kind, readonly [boolean, () => void]>;
}

/**
 * The Categories tab of Structure on a phone (ADR-0135 D5): the desktop tab's other drawing over the
 * same hooks (`useCategoriesList`: the reads, the search and what it keeps; `useCategoryDialogs`: the
 * open flow, the confirms, the active flag and what a save refreshes). It is a leaf of
 * `PhoneStructureFrame`, which draws the title bar, the tabs and the scrolling region.
 *
 * What it draws: the one ledger-level conversion note; the search and Show inactive; the three kind
 * sections (Income, Expense, Adjustment) as 44px collapsible headings with the desktop's icon, count
 * and total in the reporting currency ("no rate" opening the sheet that names the pair), collapsed
 * until opened; one card per category, stepped in 12px a level, named by its leaf with the full path
 * as the actions sheet's title. A tap opens the category's register; the kebab opens the desktop
 * menu's own items. A system category, and any category for a reader who cannot edit, has no kebab.
 *
 * A search keeps the matches and their ancestors, opens every section, leaves the section totals off
 * (a total of part of the tree would read as the whole) and turns the toggles off; clearing it brings
 * back the totals and each section's own state. The rows are windowed against the frame's scroll
 * container. New category is the floating pill, for a reader who can edit, and the sheets are
 * `CategorySheets`; Deactivate asks in a sheet, Reactivate asks nothing and says so above the list
 * when it fails.
 */
export function CategoriesPhone() {
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const navigate = useNavigate();
    const { canEdit } = useLedgerRole(ledgerId);
    const list = useCategoriesList(ledgerId);
    const {
        categories, accounts, ledgerCurrency, pathOf, query, setQuery, visible, shown, failed, loading,
    } = list;
    const flows = useCategoryDialogs({ ledgerId, categories, placement: 'sheet' });
    const {
        dialog, setDialog, mergeNotice, setMergeNotice, onSaved, onMergeSaved,
        deleteTarget, setDeleteTarget, deleteMut, deactivating, setActive,
    } = flows;
    const disclosures = useSectionDisclosures(ledgerId);
    const [incomeOpen] = disclosures.income;
    const [expenseOpen] = disclosures.expense;
    const [adjustmentOpen] = disclosures.adjustment;
    const { scrollParent } = useStructureScroll();
    const [noRate, setNoRate] = useState<readonly RateUnavailable[] | null>(null);
    const searching = visible !== null;

    // One flat run of rows, so the whole list windows as one: each non-empty kind's heading, then
    // its cards when the section is open (a search opens every section).
    const rows = useMemo<Row[]>(() => SECTIONS.flatMap((section): Row[] => {
        const tree = flattenForest(buildForest(shown.filter((c) => c.categoryKind === section.kind)));
        if (tree.length === 0) return [];
        const stored = { income: incomeOpen, expense: expenseOpen, adjustment: adjustmentOpen }[section.kind];
        const expanded = searching || stored;
        // The total is the kind's, over every category of it; a search shows part of the tree, so it is left off.
        const sum = kindTotal(searching ? null : categories, ledgerCurrency !== null, section.kind);
        const total: ReactNode = sum === null || ledgerCurrency === null
            ? null
            : sum.missing.length > 0
                ? <NoRateButton missing={sum.missing} onOpen={setNoRate} />
                : formatCurrency(sum.amount, ledgerCurrency.code);
        return [
            { kind: 'section', section, count: tree.length, expanded, total },
            ...(expanded ? tree.map((row): Row => ({ kind: 'category', row })) : []),
        ];
    }), [shown, categories, ledgerCurrency, searching, incomeOpen, expenseOpen, adjustmentOpen]);

    const menuItems = (node: CategoryNode) => categoryRowMenu(node, accounts, {
        onOpenRegister: (n) => void navigate({
            to: '/ledgers/$ledgerId/accounts/$accountId',
            params: { ledgerId, accountId: n.id },
        }),
        onAddSubCategory: (n) => setDialog({ kind: 'create', presetParentId: n.id }),
        onRename: (n) => setDialog({ kind: 'rename', node: n }),
        onMove: (n) => setDialog({ kind: 'move', node: n }),
        onMerge: (n) => setDialog({ kind: 'merge', node: n }),
        onDeactivate: flows.askDeactivate,
        onReactivate: flows.reactivate,
        onDelete: flows.askDelete,
    });

    const renderRow = (row: Row) => {
        if (row.kind === 'section') {
            const { section } = row;
            const Icon = section.icon;
            return (
                <div className="px-4 pt-2">
                    <PhoneGroupHeading
                        label={section.label}
                        count={row.count}
                        icon={<Icon className={cn('size-icon-md shrink-0', section.iconClass)} aria-hidden />}
                        total={row.total}
                        disclosure={{
                            expanded: row.expanded,
                            onToggle: disclosures[section.kind][1],
                            controls: LIST_ID,
                            // A search opens the section on its own, so there is nothing to toggle then.
                            disabled: searching,
                        }}
                    />
                </div>
            );
        }
        const { node, depth } = row.row;
        return (
            <div className="px-4 pb-2">
                <CategoryCard
                    name={node.name}
                    path={pathOf(node)}
                    inactive={!node.isActive}
                    indent={depth}
                    badges={(
                        <>
                            {!node.isActive ? <StructureBadge>Inactive</StructureBadge> : null}
                            {node.isSystem ? <StructureBadge>System</StructureBadge> : null}
                        </>
                    )}
                    // One category's own sum, converted; "no rate" when a leg needs a missing rate.
                    figure={ledgerCurrency === null ? null : node.total === null ? (
                        <span className="relative z-10">
                            <NoRateButton missing={node.rateUnavailable ?? []} onOpen={setNoRate} />
                        </span>
                    ) : formatCurrency(displayTotal(node.total, node.categoryKind), ledgerCurrency.code)}
                    secondary={transactionCountLabel(node.transactionCount)}
                    onOpen={() => void navigate({
                        to: '/ledgers/$ledgerId/accounts/$accountId',
                        params: { ledgerId, accountId: node.id },
                    })}
                    // System categories have no user actions (the server refuses them) and nor does
                    // any category for a reader who cannot edit.
                    menuItems={canEdit && !node.isSystem ? menuItems(node) : undefined}
                />
            </div>
        );
    };

    const empty = !loading && !failed && categories.length === 0;

    return (
        <div className="space-y-3">
            {/* The one ledger-level note on converted totals (ADR-0114 D7). Empty when there is none. */}
            <div className="px-4 pt-3 empty:hidden">
                <LedgerConversionNote ledgerId={ledgerId} className={PHONE_FIELD_TEXT.note} />
            </div>
            <StructureSearch
                noun="categories"
                query={query}
                onQuery={setQuery}
                showInactive={list.showInactive}
                onShowInactive={list.setShowInactive}
                disabled={failed}
                pending={loading}
            />

            {mergeNotice !== null ? (
                <p
                    role="status"
                    className="mx-4 rounded border border-border bg-surface-muted/40 px-3 py-2 text-[0.8125rem] text-text-muted"
                >
                    {mergeNotice}
                </p>
            ) : null}
            {/* Reactivating asks nothing, so it has no dialog to say it failed in. */}
            {setActive.isError && setActive.variables?.active === true ? (
                <div className="px-4">
                    <ActionError message={errorMessage(setActive.error, 'Could not reactivate the category.')} />
                </div>
            ) : null}

            {failed ? (
                <PhoneListError
                    message={errorMessage(list.categoriesQuery.error, 'Could not load categories.')}
                    onRetry={() => void list.categoriesQuery.refetch()}
                />
            ) : loading ? (
                <PhoneListLoading noun="categories" />
            ) : empty ? (
                <div className="px-4">
                    <ListEmpty
                        message="No categories yet"
                        hint="Categories say what each transaction was for. Start with a few and add more as you go."
                        action={canEdit ? (
                            <Button type="button" variant="primary" size="touch" onClick={() => setDialog({ kind: 'create' })}>
                                New category
                            </Button>
                        ) : undefined}
                    />
                </div>
            ) : shown.length === 0 ? (
                <PhoneListNoMatches query={query} noun="category" onClear={() => setQuery('')} />
            ) : (
                <div id={LIST_ID}>
                    <WindowedList
                        rows={rows}
                        getRowKey={(row) => (row.kind === 'section' ? `kind:${row.section.kind}` : row.row.node.id)}
                        renderRow={renderRow}
                        scrollParent={scrollParent}
                    />
                </div>
            )}

            {canEdit && !empty ? (
                <StructurePill
                    label="New category"
                    onPress={() => setDialog({ kind: 'create' })}
                    pending={loading}
                    disabled={failed}
                />
            ) : null}

            {noRate !== null ? <NoRateSheet missing={noRate} onClose={() => setNoRate(null)} /> : null}

            {dialog?.kind === 'create' ? (
                <CategoryCreateSheet
                    ledgerId={ledgerId}
                    accounts={accounts}
                    presetKind={dialog.presetKind}
                    presetParentId={dialog.presetParentId}
                    onClose={() => setDialog(null)}
                    onSaved={onSaved}
                />
            ) : null}
            {dialog?.kind === 'rename' ? (
                <CategoryRenameSheet
                    ledgerId={ledgerId}
                    node={dialog.node}
                    onClose={() => setDialog(null)}
                    onSaved={onSaved}
                />
            ) : null}
            {dialog?.kind === 'move' ? (
                <CategoryMoveSheet
                    ledgerId={ledgerId}
                    node={dialog.node}
                    accounts={accounts}
                    onClose={() => setDialog(null)}
                    onSaved={onSaved}
                />
            ) : null}
            {dialog?.kind === 'merge' ? (
                <CategoryMergeSheet
                    ledgerId={ledgerId}
                    node={dialog.node}
                    accounts={accounts}
                    onClose={() => setDialog(null)}
                    onSaved={onMergeSaved}
                    onMerged={(summary) => setMergeNotice(categoryMergeSummaryText(summary))}
                />
            ) : null}

            {deactivating !== null ? (
                <DeactivateConfirm
                    kind="category"
                    name={pathOf(deactivating)}
                    isConfirming={setActive.isPending}
                    error={setActive.isError ? errorMessage(setActive.error, 'Could not deactivate the category.') : null}
                    onConfirm={() => flows.confirmDeactivate(deactivating)}
                    onCancel={flows.cancelDeactivate}
                    placement="sheet"
                />
            ) : null}

            {deleteTarget ? (
                <CategoryDeleteSheet
                    path={pathOf(deleteTarget)}
                    node={deleteTarget}
                    isDeleting={deleteMut.isPending}
                    error={deleteMut.isError ? errorMessage(deleteMut.error, 'Could not delete the category.') : null}
                    onConfirmDelete={() => deleteMut.mutate(deleteTarget)}
                    onMergeInstead={() => flows.mergeInstead(deleteTarget)}
                    onCancel={() => setDeleteTarget(null)}
                />
            ) : null}
            {flows.conflictDialog}
            {setActive.dialog}
        </div>
    );
}
