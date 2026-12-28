import { useMemo, useState } from 'react';
import { useParams } from '@tanstack/react-router';

import { Button } from '@/components/ui/Button';
import type { AccountSummary, RateUnavailable } from '@/lib/types';

import { WindowedList } from '../../phone/useWindowedList';
import { Money } from '../../home/Money';
import { NoRateButton, NoRateSheet } from '../../register/investment/phone/NoRate';
import { DeactivateConfirm } from '../../structure/DeactivateConfirm';
import { PhoneGroupHeading } from '../../structure/phone/PhoneGroupHeading';
import { PhoneListError, PhoneListLoading, PhoneListNoMatches } from '../../structure/phone/PhoneStructureStates';
import { StructureCard } from '../../structure/phone/StructureCard';
import { StructurePill } from '../../structure/phone/StructurePill';
import { useStructureScroll } from '../../structure/phone/StructureScroll';
import { StructureSearch } from '../../structure/phone/StructureSearch';
import { StructureBadge } from '../../structure/StructureRow';
import { ActionError, ListEmpty } from '../../structure/StructureStates';
import { accountRowMenu } from '../accountRowMenu';
import { useAccountsList } from '../useAccountsList';
import { AccountEditorSheet } from './AccountEditorSheet';

type Row =
    | { kind: 'heading'; type: string; label: string; count: number }
    | { kind: 'account'; account: AccountSummary };

/** The empty ledger's hint, word for word the desktop's. */
const EMPTY_HINT = 'Add the bank, card, investment and loan accounts you want to track.';

/**
 * The Accounts tab of Structure on a phone (ADR-0135 D5): the desktop tab's other drawing over the
 * same hook (`useAccountsList`: the reads, the groups, the search, the balances, the `?edit=` link,
 * the Deactivate and Reactivate actions). It is a leaf of `PhoneStructureFrame`, which draws the
 * title bar, the tabs and the scrolling region; this draws what is inside the tab.
 *
 * What it draws: the search and Show inactive; the groups in the desktop's order and words (Banking,
 * Credit cards, Investments, Assets, Liabilities, Loans), each under a plain heading with its count,
 * always open and with no total; one card per account (name and badges, the balance in the account's
 * own currency, then the institution and currency and the "N to review" pill). A tap on a card opens
 * the register; the 44px kebab opens the actions sheet, the desktop menu's own items. A system
 * account and a viewer's cards have no kebab. A card's balance is not drawn until the Overview's read
 * lands, and reads "no rate", which opens the sheet that names the pair, where the rate is missing.
 *
 * The rows are windowed against the frame's scroll container, so a long ledger draws what is in view.
 * Loading is six skeleton cards with the controls held; empty says what the desktop says with its
 * own New account button (and no floating pill); a search that finds nothing offers Clear search;
 * a failed read says so with Try again and the controls off. New account is the floating pill, drawn
 * only for a reader who can edit. The editor is `AccountEditorSheet`, opened by the pill, a card's
 * Edit… or the `?edit=` link; Deactivate asks in a sheet.
 */
export function AccountsPhone() {
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const list = useAccountsList(ledgerId, 'sheet');
    const {
        canEdit, accounts, groups, balanceOf, loading, failed, query, setQuery, showInactive, setShowInactive,
    } = list;
    const { scrollParent } = useStructureScroll();
    const [noRate, setNoRate] = useState<readonly RateUnavailable[] | null>(null);

    const rows = useMemo<Row[]>(
        () => groups.flatMap((g): Row[] => [
            { kind: 'heading', type: g.type, label: g.label, count: g.rows.length },
            ...g.rows.map((account): Row => ({ kind: 'account', account })),
        ]),
        [groups],
    );

    const menuItems = (a: AccountSummary) => accountRowMenu(a, {
        openRegister: list.openRegister,
        edit: list.openEdit,
        deactivate: list.askDeactivate,
        reactivate: list.reactivate,
    });

    const empty = !loading && !failed && accounts.length === 0;

    const renderRow = (row: Row) => {
        if (row.kind === 'heading') {
            return (
                <div className="px-4 pt-2">
                    <PhoneGroupHeading label={row.label} count={row.count} />
                </div>
            );
        }
        const a = row.account;
        const balance = balanceOf.get(a.id);
        // A balance that needs a rate the ledger lacks reads "no rate", and its figure opens the sheet naming it.
        const needsRate = balance !== undefined && balance.balance === null && balance.rateUnavailable.length > 0;
        return (
            <div className="px-4 pb-2">
                <StructureCard
                    title={a.name}
                    inactive={!a.isActive}
                    badges={(
                        <>
                            {!a.isActive ? <StructureBadge>Inactive</StructureBadge> : null}
                            {a.isSystem ? <StructureBadge>System</StructureBadge> : null}
                        </>
                    )}
                    figure={balance === undefined ? null : needsRate ? (
                        <span className="relative z-10">
                            <NoRateButton missing={balance.rateUnavailable} onOpen={setNoRate} />
                        </span>
                    ) : (
                        <Money
                            amount={balance.balance}
                            currency={a.currencyCode}
                            tone="fixed"
                            rateUnavailable={balance.rateUnavailable}
                            className="text-[0.9375rem] font-normal"
                        />
                    )}
                    secondary={[a.institutionName, a.currencyCode].filter(Boolean).join(' · ') || null}
                    pill={a.needsReviewCount > 0 ? (
                        <span className="rounded-full bg-accent-soft px-2 py-px font-medium text-accent-soft-text">
                            {a.needsReviewCount} to review
                        </span>
                    ) : null}
                    onOpen={() => list.openRegister(a)}
                    // A reader who cannot edit, and a system account, have no menu at all.
                    menuItems={canEdit && !a.isSystem ? menuItems(a) : undefined}
                />
            </div>
        );
    };

    return (
        <div className="space-y-3">
            <StructureSearch
                noun="accounts"
                query={query}
                onQuery={setQuery}
                showInactive={showInactive}
                onShowInactive={setShowInactive}
                disabled={failed}
                pending={loading}
            />

            {/* Reactivating asks nothing, so it has no dialog to say it failed in. */}
            {list.reactivateError !== null ? (
                <div className="px-4"><ActionError message={list.reactivateError} /></div>
            ) : null}

            {failed ? (
                <PhoneListError message={list.loadError} onRetry={list.reload} />
            ) : loading ? (
                <PhoneListLoading noun="accounts" />
            ) : empty ? (
                <div className="px-4">
                    <ListEmpty
                        message="No accounts yet"
                        hint={EMPTY_HINT}
                        action={canEdit ? (
                            <Button type="button" variant="primary" size="touch" onClick={list.openCreate}>
                                New account
                            </Button>
                        ) : undefined}
                    />
                </div>
            ) : groups.length === 0 ? (
                <PhoneListNoMatches query={query} noun="account" onClear={() => setQuery('')} />
            ) : (
                <WindowedList
                    rows={rows}
                    getRowKey={(row) => (row.kind === 'heading' ? `group:${row.type}` : row.account.id)}
                    renderRow={renderRow}
                    scrollParent={scrollParent}
                />
            )}

            {canEdit && !empty ? (
                <StructurePill label="New account" onPress={list.openCreate} pending={loading} disabled={failed} />
            ) : null}

            {noRate !== null ? <NoRateSheet missing={noRate} onClose={() => setNoRate(null)} /> : null}

            {list.deactivating !== null ? (
                <DeactivateConfirm
                    kind="account"
                    name={list.deactivating.name}
                    isConfirming={list.deactivateConfirming}
                    error={list.deactivateError}
                    onConfirm={list.confirmDeactivate}
                    onCancel={list.cancelDeactivate}
                    placement="sheet"
                />
            ) : null}

            {list.conflictDialog}

            {list.editor !== null ? (
                <AccountEditorSheet
                    ledgerId={ledgerId}
                    account={list.editor.mode === 'edit' ? list.editor.account : null}
                    onClose={list.closeEditor}
                    onSaved={() => { /* the sheet invalidated the accounts cache; the list refetches */ }}
                />
            ) : list.linked !== null ? (
                <AccountEditorSheet
                    ledgerId={ledgerId}
                    account={list.linked}
                    onClose={list.closeLinked}
                    onSaved={() => { /* the sheet invalidated the accounts cache; the list refetches */ }}
                />
            ) : null}
        </div>
    );
}
