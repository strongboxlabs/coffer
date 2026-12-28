import { useMemo, useRef } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { Scale, TrendingDown, TrendingUp } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

import type { CategoryNode } from '@/lib/types';
import { formatCurrency } from '@/lib/money';
import { errorMessage } from '@/lib/errorMessage';
import { cn } from '@/lib/cn';
import { usePersistedDisclosure } from '@/lib/usePersistedDisclosure';
import { useLedgerRole } from '@/lib/useLedgerRole';
import { NO_RATE_LABEL, rateUnavailableTitle } from '@/lib/conversion';
import { Button } from '@/components/ui/Button';
import { Panel } from '@/components/ui/Panel';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ContextMenu } from '@/components/ui/ContextMenu';
import { useRowRemovalFocus } from '@/components/ui/rowRemovalFocus';

import { LedgerConversionNote } from '@/components/LedgerConversionNote';

import { NoRate } from '../home/Money';
import { DeactivateConfirm } from '../structure/DeactivateConfirm';
import { rowLinkClass, transactionCountLabel } from '../structure/rowStyles';
import { StructureGroupHeading } from '../structure/StructureGroupHeading';
import { StructureBadge, StructureRow } from '../structure/StructureRow';
import { ActionError, ListEmpty, ListError, ListLoading, ListNoMatches } from '../structure/StructureStates';
import { StructureToolbar } from '../structure/StructureToolbar';
import { useRowMenu } from '../structure/useRowMenu';
import {
    buildForest,
    flattenForest,
    type CategoryTreeNode,
} from './categoryTree';
import {
    CategoryCreateDialog,
    CategoryMergeDialog,
    CategoryMoveDialog,
    CategoryRenameDialog,
} from './CategoryDialogs';
import { categoryDeleteFacts } from './categoryDeleteFacts';
import { CategoryDeleteBody } from './categoryDialogParts';
import { categoryRowMenu } from './categoryRowMenu';
import { displayTotal, kindTotal, SECTION_KINDS } from './categoryTotals';
import { categoryMergeSummaryText } from './mergeSummary';
import { useCategoriesList } from './useCategoriesList';
import { useCategoryDialogs } from './useCategoryDialogs';

/**
 * The Categories tab of Structure (ADR-0017 / ADR-0068 Slice A, ADR-0111). Manage the budget
 * categories that are otherwise only reachable inline in the transaction
 * editor: see the full income/expense hierarchy, create / rename / move /
 * merge / delete / deactivate, with per-category usage counts. Categories ARE accounts
 * (`account_type='category'`), so this reads the dedicated /categories
 * endpoint (hierarchy + usage) and writes through the accounts endpoints
 * (create/rename/active) plus the /categories hierarchy ops (move/merge/delete).
 *
 * The toolbar, the row, the menu and the states are the ones the other two tabs use. What is
 * this list's own is the kind sections, which collapse and carry a total, and the tree.
 *
 * What the list reads is `useCategoriesList`, and what the flows write is `useCategoryDialogs` and
 * the form hooks beside it, which the phone's sheets read too; this file is the desktop's drawing.
 */
export function CategoriesPanel({ ledgerId }: { ledgerId: string }) {
    const navigate = useNavigate();
    const { canEdit } = useLedgerRole(ledgerId);
    const list = useCategoriesList(ledgerId);
    const {
        categories, accounts, ledgerCurrency, pathOf, query, setQuery, visible, shown, failed, loading,
    } = list;
    const flows = useCategoryDialogs({ ledgerId, categories });
    const {
        dialog, setDialog, mergeNotice, setMergeNotice, onSaved, onMergeSaved,
        deleteTarget, setDeleteTarget, deleteMut, deactivating, setActive,
    } = flows;
    const rowMenu = useRowMenu<CategoryNode>();
    // A category deleted or merged away takes its row's kebab with it: focus goes
    // to the next row's in the order drawn (each kind's tree, kind by kind), the
    // previous row's, or New category (ADR-0023 §L). A row in a folded group has
    // no kebab on the page and is passed over.
    const newCategoryRef = useRef<HTMLButtonElement | null>(null);
    const rowControl = useRowRemovalFocus(list.drawnOrder, newCategoryRef);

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

    const renderRow = (row: CategoryTreeNode) => {
        const { node, depth } = row;
        return (
            <StructureRow
                key={node.id}
                depth={depth}
                name={(
                    <Link
                        to="/ledgers/$ledgerId/accounts/$accountId"
                        params={{ ledgerId, accountId: node.id }}
                        title={`Open the ${pathOf(node)} register`}
                        className={rowLinkClass(!node.isActive)}
                    >
                        {node.name}
                    </Link>
                )}
                badges={(
                    <>
                        {!node.isActive ? <StructureBadge>Inactive</StructureBadge> : null}
                        {node.isSystem ? <StructureBadge>System</StructureBadge> : null}
                    </>
                )}
                count={transactionCountLabel(node.transactionCount)}
                // One category's own sum, converted; "no rate" when a leg needs a missing rate.
                amount={ledgerCurrency === null
                    ? null
                    : node.total === null
                        ? <NoRate missing={node.rateUnavailable ?? []} />
                        : formatCurrency(displayTotal(node.total, node.categoryKind), ledgerCurrency.code)}
                // System categories (e.g. Uncategorized) have no user actions — the server rejects
                // mutating them — and nor does any row for a reader who cannot edit.
                menu={!canEdit
                    ? undefined
                    : node.isSystem
                        ? 'none'
                        : { label: `Actions for ${pathOf(node)}`, onOpen: (anchor) => rowMenu.open(node, anchor) }}
                menuControl={rowControl(node.id)}
            />
        );
    };

    const sections = [
        { kind: SECTION_KINDS[0], label: 'Income', icon: TrendingUp, iconClass: 'text-state-success' },
        { kind: SECTION_KINDS[1], label: 'Expense', icon: TrendingDown, iconClass: 'text-state-danger' },
        { kind: SECTION_KINDS[2], label: 'Adjustment', icon: Scale, iconClass: 'text-text-muted' },
    ] as const;

    return (
        <div className="space-y-4">
            {/* The one ledger-level note on converted totals (ADR-0114 D7): each
                category's total combines the accounts its lines are paid from. */}
            <LedgerConversionNote ledgerId={ledgerId} />
            <StructureToolbar
                noun="categories"
                query={query}
                onQuery={setQuery}
                showInactive={list.showInactive}
                onShowInactive={list.setShowInactive}
                createLabel={canEdit ? 'New category' : undefined}
                onCreate={canEdit ? () => setDialog({ kind: 'create' }) : undefined}
                createRef={newCategoryRef}
                disabled={failed}
                pending={loading}
            />

            {mergeNotice !== null ? (
                <p role="status" className="rounded border border-border bg-surface-muted/40 px-2 py-1 text-xs text-text-muted">
                    {mergeNotice}
                </p>
            ) : null}
            {/* Reactivating asks nothing, so it has no dialog to say it failed in. */}
            {setActive.isError && setActive.variables?.active === true ? (
                <ActionError message={errorMessage(setActive.error, 'Could not reactivate the category.')} />
            ) : null}

            {failed ? (
                <ListError
                    message={errorMessage(list.categoriesQuery.error, 'Could not load categories.')}
                    onRetry={() => void list.categoriesQuery.refetch()}
                />
            ) : loading ? (
                <ListLoading noun="categories" />
            ) : categories.length === 0 ? (
                <ListEmpty
                    message="No categories yet"
                    hint="Categories say what each transaction was for. Start with a few and add more as you go."
                    action={canEdit ? (
                        <Button type="button" variant="primary" size="sm" onClick={() => setDialog({ kind: 'create' })}>
                            New category
                        </Button>
                    ) : undefined}
                />
            ) : shown.length === 0 ? (
                <ListNoMatches query={query} noun="category" onClear={() => setQuery('')} />
            ) : (
                sections.map((s) => (
                    <KindSection
                        key={s.kind}
                        kind={s.kind}
                        label={s.label}
                        icon={s.icon}
                        iconClass={s.iconClass}
                        categories={shown}
                        // The total is the kind's, over every category of it. A search shows part of
                        // the tree, and a total of part of it would read as the whole.
                        totalOf={visible === null ? categories : null}
                        ledgerCurrency={ledgerCurrency}
                        searching={visible !== null}
                        renderRow={renderRow}
                        ledgerId={ledgerId}
                    />
                ))
            )}

            {rowMenu.menu ? (
                <ContextMenu
                    anchor={rowMenu.menu.anchor}
                    label={`Actions for ${pathOf(rowMenu.menu.row)}`}
                    items={menuItems(rowMenu.menu.row)}
                    onClose={rowMenu.close}
                />
            ) : null}

            {dialog?.kind === 'create' ? (
                <CategoryCreateDialog
                    ledgerId={ledgerId}
                    accounts={accounts}
                    presetKind={dialog.presetKind}
                    presetParentId={dialog.presetParentId}
                    onClose={() => setDialog(null)}
                    onSaved={onSaved}
                />
            ) : null}
            {dialog?.kind === 'rename' ? (
                <CategoryRenameDialog
                    ledgerId={ledgerId}
                    node={dialog.node}
                    onClose={() => setDialog(null)}
                    onSaved={onSaved}
                />
            ) : null}
            {dialog?.kind === 'move' ? (
                <CategoryMoveDialog
                    ledgerId={ledgerId}
                    node={dialog.node}
                    accounts={accounts}
                    onClose={() => setDialog(null)}
                    onSaved={onSaved}
                />
            ) : null}
            {dialog?.kind === 'merge' ? (
                <CategoryMergeDialog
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
                />
            ) : null}

            {deleteTarget ? (
                <DeleteCategoryConfirm
                    path={pathOf(deleteTarget)}
                    node={deleteTarget}
                    isDeleting={deleteMut.isPending}
                    error={deleteMut.isError
                        ? errorMessage(deleteMut.error, 'Could not delete the category.')
                        : null}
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

/**
 * One kind's section: a header (disclosure + icon + label + count, then the kind's total) over
 * the tree, which is a panel of rows.
 *
 * COLLAPSIBLE because a real taxonomy is long. The Demo's expense categories alone run to
 * about eighty, so a third section below them sits about 2500px down and
 * reaching it means scrolling past everything — which is what made adding the
 * Adjustment section a nuisance rather than a fix. Collapsing is the general
 * answer: the same scroll is in the way of the Expense total and of anything else below the
 * fold.
 *
 * The toggle is the heading only. The total sits OUTSIDE it, because a button that both
 * reads a figure and collapses the list is a trap.
 *
 * State persists per ledger via {@link usePersistedDisclosure}, the same hook
 * (and the same reasoning) as the hub sections. A kind with nothing to show is left out
 * (there is no create button here to reach an empty one with: New category is the toolbar's,
 * and its dialog asks for the kind), and a search opens every section it found something in.
 */
function KindSection({
    kind, label, icon: Icon, iconClass, categories, totalOf, ledgerCurrency, searching, renderRow, ledgerId,
}: {
    kind: string;
    label: string;
    icon: LucideIcon;
    iconClass: string;
    /** The categories to draw: all of them, or what a search kept. */
    categories: readonly CategoryNode[];
    /** What the section's total is summed over, or null to leave the total off. */
    totalOf: readonly CategoryNode[] | null;
    /** The ledger's reporting currency, every total converted into it; null until the
     *  categories read has answered. */
    ledgerCurrency: { code: string } | null;
    searching: boolean;
    renderRow: (row: CategoryTreeNode) => React.ReactNode;
    ledgerId: string;
}) {
    // COLLAPSED until the user says otherwise. The screen then opens as header rows carrying
    // the totals, and expanding one is a click — rather than opening on a taxonomy long enough
    // that the section you came for is off-screen.
    //
    // Uniform across the three kinds rather than "collapse the big one":
    // whatever row count would justify that rule is a number read off this
    // ledger, and a taxonomy that makes Income the long section is somebody's
    // ordinary ledger.
    const [stored, toggle] = usePersistedDisclosure(
        `coffer.categories.${ledgerId}.${kind}.expanded`, false);
    const expanded = searching || stored;
    const bodyId = `categories-${kind}-body`;
    const rows = useMemo(
        () => flattenForest(buildForest(categories.filter((c) => c.categoryKind === kind))),
        [categories, kind],
    );
    const sectionTotal = useMemo(
        () => kindTotal(totalOf, ledgerCurrency !== null, kind),
        [totalOf, ledgerCurrency, kind],
    );

    if (rows.length === 0) return null;

    return (
        <section className="space-y-1">
            <StructureGroupHeading
                label={label}
                count={rows.length}
                icon={<Icon className={cn('size-icon-md shrink-0', iconClass)} aria-hidden />}
                total={sectionTotal !== null && ledgerCurrency !== null
                    ? sectionTotal.missing.length > 0
                        ? {
                            // The marker's subtle colour, with the missing rates on hover.
                            text: NO_RATE_LABEL,
                            mixed: true,
                            title: rateUnavailableTitle(sectionTotal.missing),
                        }
                        : {
                            text: formatCurrency(sectionTotal.amount, ledgerCurrency.code),
                            title: `Total ${label.toLowerCase()} across all ${label.toLowerCase()} categories`,
                        }
                    : undefined}
                disclosure={{
                    expanded,
                    onToggle: toggle,
                    controls: bodyId,
                    // A search opens the section on its own, so there is nothing to toggle then.
                    disabled: searching,
                }}
            />
            <div id={bodyId} hidden={!expanded}>
                <Panel>
                    <ul className="divide-y divide-border">{rows.map(renderRow)}</ul>
                </Panel>
            </div>
        </section>
    );
}

/** Adaptive delete dialog: a normal danger-confirm when the category is
 *  empty, or an explain-and-redirect-to-merge when it's still in use
 *  (the server blocks the delete; the UI offers the path forward). */
function DeleteCategoryConfirm({
    node, path, isDeleting, error, onConfirmDelete, onMergeInstead, onCancel,
}: {
    node: CategoryNode;
    /** Full Parent/Child path. A modal has no tree around it, and two
     *  same-named leaves under different parents are indistinguishable by
     *  leaf alone — on a DESTRUCTIVE confirm that is the worst place for it. */
    path: string;
    isDeleting: boolean;
    error: string | null;
    onConfirmDelete: () => void;
    onMergeInstead: () => void;
    onCancel: () => void;
}) {
    const facts = categoryDeleteFacts(node, path);
    return (
        <ConfirmDialog
            open
            variant={facts.variant}
            title={facts.title}
            confirmLabel={facts.confirmLabel}
            isConfirming={isDeleting}
            body={<CategoryDeleteBody node={node} error={error} />}
            onConfirm={facts.inUse ? onMergeInstead : onConfirmDelete}
            onCancel={onCancel}
        />
    );
}
