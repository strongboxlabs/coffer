import { useMemo, useRef } from 'react';
import { Link, useParams } from '@tanstack/react-router';

import type { AccountSummary } from '@/lib/types';
import { Button } from '@/components/ui/Button';
import { ContextMenu } from '@/components/ui/ContextMenu';
import { Panel } from '@/components/ui/Panel';
import { useRowRemovalFocus } from '@/components/ui/rowRemovalFocus';

import { Money } from '../home/Money';
import { DeactivateConfirm } from '../structure/DeactivateConfirm';
import { rowLinkClass } from '../structure/rowStyles';
import { StructureGroupHeading } from '../structure/StructureGroupHeading';
import { StructureBadge, StructureRow } from '../structure/StructureRow';
import { ActionError, ListEmpty, ListError, ListLoading, ListNoMatches } from '../structure/StructureStates';
import { StructureToolbar } from '../structure/StructureToolbar';
import { useRowMenu } from '../structure/useRowMenu';
import { AccountEditorDialog } from './AccountEditorDialog';
import { accountRowMenu } from './accountRowMenu';
import { useAccountsList } from './useAccountsList';

// The Accounts tab of Structure (ADR-0050, ADR-0111) — accounts grouped by type, on the same
// toolbar, row and menu as the other two tabs. "Show inactive" starts off, matching the
// sidebar. Create and edit go through AccountEditorDialog, for a reader who can edit; a
// system account (Holdings siblings are filtered server-side; Uncategorized etc. carry
// is_system) is read-only. The trail, heading and tab strip are the Structure layout's.
// The list model is `useAccountsList`, which the phone's Accounts tab draws as well; this file
// is the desktop's drawing of it.

export function AccountsManagementPage() {
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const list = useAccountsList(ledgerId);
    const {
        canEdit, accounts, groups, balanceOf, loading, failed, query, setQuery, showInactive, setShowInactive,
    } = list;
    const rowMenu = useRowMenu<AccountSummary>();

    // An account deactivated while inactive ones are hidden leaves the list, and
    // its row's kebab with it: focus goes to the next row's, the previous row's,
    // or New account (ADR-0023 §L).
    const newAccountRef = useRef<HTMLButtonElement | null>(null);
    const rowControl = useRowRemovalFocus(
        useMemo(() => groups.flatMap((g) => g.rows.map((a) => a.id)), [groups]),
        newAccountRef,
    );

    const menuItems = (a: AccountSummary) => accountRowMenu(a, {
        openRegister: list.openRegister,
        edit: list.openEdit,
        deactivate: list.askDeactivate,
        reactivate: list.reactivate,
    });

    const newAccount = canEdit
        ? (
            <Button type="button" variant="primary" size="sm" onClick={list.openCreate}>
                New account
            </Button>
        )
        : undefined;

    return (
        <div className="space-y-4">
            <StructureToolbar
                noun="accounts"
                query={query}
                onQuery={setQuery}
                showInactive={showInactive}
                onShowInactive={setShowInactive}
                createLabel={canEdit ? 'New account' : undefined}
                onCreate={canEdit ? list.openCreate : undefined}
                createRef={newAccountRef}
                disabled={failed}
                pending={loading}
            />

            {/* Reactivating asks nothing, so it has no dialog to say it failed in. */}
            {list.reactivateError !== null ? <ActionError message={list.reactivateError} /> : null}

            {failed ? (
                <ListError
                    message={list.loadError}
                    onRetry={list.reload}
                />
            ) : loading ? (
                <ListLoading noun="accounts" />
            ) : accounts.length === 0 ? (
                <ListEmpty
                    message="No accounts yet"
                    hint="Add the bank, card, investment and loan accounts you want to track."
                    action={newAccount}
                />
            ) : groups.length === 0 ? (
                <ListNoMatches query={query} noun="account" onClear={() => setQuery('')} />
            ) : (
                groups.map((group) => (
                    <section key={group.type} className="space-y-1">
                        <StructureGroupHeading label={group.label} count={group.rows.length} />
                        <Panel>
                            <ul className="divide-y divide-border">
                                {group.rows.map((a) => (
                                    <StructureRow
                                        key={a.id}
                                        name={(
                                            <Link
                                                to="/ledgers/$ledgerId/accounts/$accountId"
                                                params={{ ledgerId, accountId: a.id }}
                                                className={rowLinkClass(!a.isActive)}
                                            >
                                                {a.name}
                                            </Link>
                                        )}
                                        badges={(
                                            <>
                                                {!a.isActive ? <StructureBadge>Inactive</StructureBadge> : null}
                                                {a.isSystem ? <StructureBadge>System</StructureBadge> : null}
                                            </>
                                        )}
                                        secondary={[a.institutionName, a.currencyCode].filter(Boolean).join(' · ') || null}
                                        amount={balanceOf.has(a.id) ? (
                                            <Money
                                                amount={balanceOf.get(a.id)!.balance}
                                                currency={a.currencyCode}
                                                tone="fixed"
                                                rateUnavailable={balanceOf.get(a.id)!.rateUnavailable}
                                                className="text-xs font-normal"
                                            />
                                        ) : null}
                                        count={a.needsReviewCount > 0 ? (
                                            <span className="rounded-full bg-accent-soft px-2 py-px font-medium text-accent-soft-text">
                                                {a.needsReviewCount} to review
                                            </span>
                                        ) : null}
                                        menu={!canEdit
                                            ? undefined
                                            : a.isSystem
                                                ? 'none'
                                                : { label: `Actions for ${a.name}`, onOpen: (anchor) => rowMenu.open(a, anchor) }}
                                        menuControl={rowControl(a.id)}
                                    />
                                ))}
                            </ul>
                        </Panel>
                    </section>
                ))
            )}

            {rowMenu.menu ? (
                <ContextMenu
                    anchor={rowMenu.menu.anchor}
                    label={`Actions for ${rowMenu.menu.row.name}`}
                    items={menuItems(rowMenu.menu.row)}
                    onClose={rowMenu.close}
                />
            ) : null}

            {list.deactivating !== null ? (
                <DeactivateConfirm
                    kind="account"
                    name={list.deactivating.name}
                    isConfirming={list.deactivateConfirming}
                    error={list.deactivateError}
                    onConfirm={list.confirmDeactivate}
                    onCancel={list.cancelDeactivate}
                />
            ) : null}

            {list.conflictDialog}

            {list.editor !== null ? (
                <AccountEditorDialog
                    ledgerId={ledgerId}
                    account={list.editor.mode === 'edit' ? list.editor.account : null}
                    onClose={list.closeEditor}
                    onSaved={() => { /* dialog invalidated the accounts cache; the list refetches */ }}
                />
            ) : list.linked !== null ? (
                <AccountEditorDialog
                    ledgerId={ledgerId}
                    account={list.linked}
                    onClose={list.closeLinked}
                    onSaved={() => { /* dialog invalidated the accounts cache; the list refetches */ }}
                />
            ) : null}
        </div>
    );
}
