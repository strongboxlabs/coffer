import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';

import type { ContextMenuItem } from '@/components/ui/ContextMenu';
import { fetchHeaderLegs } from '@/lib/api';
import type { AccountSummary, InvestmentRow } from '@/lib/types';

import type { InvestmentTxnDraft } from '../../investment-edit/validation';
import { judgeInvestmentAccept, type AcceptJudgement } from './investmentAcceptJudgement';
import { isLedgerInvestmentAction } from './registerModel';
import type { InvestmentRegisterActions } from './useInvestmentRegisterActions';

/** A reminder prefilled from a row: the brokerage it is the register of, and the inverted draft. */
export interface ReminderFromInvestment {
    sourceAccountId: string;
    draft: InvestmentTxnDraft;
}

/** What choosing an item does to the surface that shows the menu. */
export interface InvestmentRowMenuHandlers {
    onEdit: (headerId: string) => void;
    /** Open the new-transaction editor seeded with this draft. */
    onDuplicate: (draft: InvestmentTxnDraft) => void;
    onCreateReminder: (reminder: ReminderFromInvestment) => void;
    /** Go to the counterparty's register, focused on the row. */
    onShowOtherSide: (counterpartyAccountId: string, headerId: string) => void;
    onShowRawData: (target: InvestmentRow) => void;
    onDelete: (target: InvestmentRow) => void;
}

export interface UseInvestmentRowMenuArgs {
    ledgerId: string;
    accountId: string;
    accounts: readonly AccountSummary[] | undefined;
    /** The row whose menu is open, or null: only an open menu reads the row's legs. */
    openTarget: InvestmentRow | null;
    actions: Pick<
        InvestmentRegisterActions,
        'approveMutation' | 'acceptHintMutation' | 'draftFromRow' | 'duplicateDraftOf'
    >;
    handlers: InvestmentRowMenuHandlers;
}

/** The row menu's Accept while its row is read, once read and judged. */
type MenuAccept = { state: 'checking' } | AcceptJudgement;

/**
 * The investment register's row menu, as the items every surface shows (the desktop's
 * context menu, any sheet that lists the same rows): which items a row offers, in what
 * order, and when each is unavailable and why. The items carry the gates, so a viewer's
 * filter (`rowActionsFor`) and a surface's own rendering sit on top of one list.
 *
 * Accept is the editor's: it is offered exactly when the editor's Accept button would be
 * enabled for the row, and what it writes is what that button writes. The editor opens
 * on the row's full leg set, so the menu reads it while it is open (the same
 * ['header-legs'] read the editor seeds from) and judges it with the one
 * `judgeInvestmentAccept` the bulk Accept uses. A disabled item says why in its `title`.
 */
export function useInvestmentRowMenu({
    ledgerId,
    accountId,
    accounts,
    openTarget,
    actions,
    handlers,
}: UseInvestmentRowMenuArgs) {
    const acceptTargetId = openTarget !== null && openTarget.needsReview
        && !openTarget.isReadOnly ? openTarget.headerId : null;
    const acceptLegsQuery = useQuery({
        queryKey: ['header-legs', ledgerId, acceptTargetId],
        queryFn: () => fetchHeaderLegs(ledgerId, acceptTargetId!),
        enabled: acceptTargetId !== null,
        staleTime: 0,
    });
    const menuAccept = useMemo((): MenuAccept | null => {
        if (acceptTargetId === null) return null;
        if (acceptLegsQuery.isError) {
            return { state: 'blocked', reasons: ['The transaction could not be read.'] };
        }
        // Not while a read is in flight: cached legs may predate a write, and a hint row's
        // Accept saves what they say.
        if (acceptLegsQuery.data === undefined || acceptLegsQuery.isFetching) return { state: 'checking' };
        return judgeInvestmentAccept(acceptTargetId, accountId, acceptLegsQuery.data, accounts ?? []);
    }, [
        acceptTargetId, acceptLegsQuery.isError, acceptLegsQuery.isFetching, acceptLegsQuery.data,
        accountId, accounts,
    ]);

    function buildRowMenuItems(target: InvestmentRow): ContextMenuItem[] {
        // Read-only rows (a split line seen from its other side, an
        // investment event's counterpart) are edited in the register that
        // owns them. Hide Edit, Duplicate + Delete; keep "Show raw data"
        // for inspection and "Show other side" so the user can jump to the
        // owner to edit (parity with bank register's same affordance).
        const isReadOnly = target.isReadOnly;
        const items: ContextMenuItem[] = [];
        // Accept sits at the top when the row still carries the review flag,
        // matching the bank register: it is the primary action on a freshly
        // imported row, and burying it behind Edit is what made the editor the
        // only route to it. A read-only row is excluded alongside Edit and
        // Delete.
        if (target.needsReview && !isReadOnly) {
            // Accept is the editor's: offered exactly when the editor's Accept button would
            // be enabled for this row, and what it writes is what that button writes.
            if (menuAccept === null || menuAccept.state === 'checking') {
                items.push({
                    id: 'accept',
                    label: 'Accept',
                    onSelect: () => undefined,
                    disabled: true,
                    title: 'Checking whether this transaction can be accepted…',
                });
            } else if (menuAccept.state === 'blocked') {
                items.push({
                    id: 'accept',
                    label: 'Accept',
                    onSelect: () => undefined,
                    disabled: true,
                    title: menuAccept.reasons.join('\n'),
                });
            } else {
                const { verdict } = menuAccept;
                items.push({
                    id: 'accept',
                    label: 'Accept',
                    onSelect: () => (verdict.promotesHint
                        ? actions.acceptHintMutation.mutate({ headerId: target.headerId, body: verdict.body })
                        : actions.approveMutation.mutate(target.headerId)),
                });
            }
        }
        if (!isReadOnly) {
            items.push({
                id: 'edit',
                label: 'Edit',
                onSelect: () => handlers.onEdit(target.headerId),
                shortcutHint: 'Enter',
            });
            // Duplicate (parity with the bank register): open the
            // new-transaction editor pre-seeded with a copy of this
            // row's draft. We invert the source legs with the SAME
            // `legsToDraft` the edit path uses (full leg set keyed by
            // header id), then open 'new' mode with that seed — so the
            // save POSTs a fresh header. Gated here inside
            // `!isReadOnly`, so a read-only row (incl. a read-only
            // split-parent) never offers it, exactly like Delete.
            // Only investment-shape rows (recognized action) can be
            // inverted; bank-shape cash rows lack posting roles, so the
            // item is omitted there rather than seeding a broken draft.
            if (isLedgerInvestmentAction(target.investmentAction)) {
                const action = target.investmentAction;
                items.push({
                    id: 'duplicate',
                    label: 'Duplicate',
                    shortcutHint: '⌘D',
                    onSelect: () => {
                        void (async () => {
                            handlers.onDuplicate(await actions.duplicateDraftOf(target, action));
                        })();
                    },
                });
                items.push({
                    id: 'create-reminder',
                    label: 'Create reminder',
                    onSelect: () => {
                        void (async () => {
                            // The reminder is this register's. A transfer of shares
                            // read from its destination keeps its source in the draft
                            // (named as "From"), but the server stores no transfer of
                            // shares as a series (a one-time move), so the reminder
                            // saves only once its action is changed, and the draft's
                            // brokerage then follows the action to this register
                            // (ADR-0119 D14), the account the dialog names.
                            handlers.onCreateReminder({
                                sourceAccountId: accountId,
                                draft: await actions.draftFromRow(target, action),
                            });
                        })();
                    },
                });
            }
        }
        // "Show other side" navigates to the counterparty's register
        // with ?focus=<headerId> so that page scrolls + focuses the
        // row. On a read-only row this is the ONLY way to reach the
        // register that can edit it. On an editable row it's a
        // convenience navigation to the counterparty's view.
        items.push({
            id: 'show-other-side',
            label: 'Show other side',
            onSelect: () => {
                if (target.counterpartyAccountId === null) return;
                handlers.onShowOtherSide(target.counterpartyAccountId, target.headerId);
            },
            disabled: target.counterpartyAccountId === null,
        });
        items.push({
            id: 'raw',
            label: 'Show raw data',
            onSelect: () => handlers.onShowRawData(target),
        });
        if (!isReadOnly) {
            items.push({
                id: 'delete',
                label: 'Delete',
                onSelect: () => handlers.onDelete(target),
                danger: true,
            });
        }
        return items;
    }

    return { buildRowMenuItems };
}
