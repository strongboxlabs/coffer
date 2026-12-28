import type { AccountSummary } from '@/lib/types';

import { ACCEPT_NOT_EDITABLE } from '../investmentAcceptJudgement';
import type { InvestmentEditorSession } from '../useInvestmentEditorSession';
import { HostStateSheet } from './HostStateSheet';
import { InvestmentTxnEditorSheet } from './InvestmentTxnEditorSheet';

/**
 * Where the phone register opens the investment editor for New, Edit and Duplicate: the
 * editor session's state drawn as a tall sheet.
 *
 * The editor is the phone editor sheet (InvestmentTxnEditorSheet), which is its own
 * full-height sheet and holds the draft; the session's modes and close are what it is given.
 *
 * A new transaction opens at once. An edit waits for the row's full leg set (the editor
 * seeds its draft once, from it), so until it lands a sheet of this file's own, in the
 * editor's frame (its heading and the brokerage and currency under it, a body, a footer),
 * shows `Loading…`; and says so if the legs cannot be read, with Retry beside Close: unlike
 * the desktop, no row is left in view to wait on silently.
 */
export function EditorSheetHost({
    ledgerId,
    accountId,
    accounts,
    isTradeCommission,
    editor,
}: {
    ledgerId: string;
    accountId: string;
    accounts: readonly AccountSummary[];
    isTradeCommission: boolean;
    editor: InvestmentEditorSession;
}) {
    if (!editor.isEditing) return null;
    const creating = editor.isCreatingNew;
    const mode = creating ? editor.newMode : editor.editMode;
    // A new transaction's close drops a Duplicate seed too; an edit's leaves nothing behind.
    const close = creating ? editor.cancelEdit : editor.cancelRowEdit;

    if (mode !== null) {
        return (
            <InvestmentTxnEditorSheet
                ledgerId={ledgerId}
                brokerageAccountId={accountId}
                accounts={accounts}
                isTradeCommission={isTradeCommission}
                onCancel={close}
                mode={mode}
            />
        );
    }

    // No editor yet (loading, or it could not open): there is no draft, so the sheet closes as
    // any other does, by its Close, the backdrop, Escape or Back.
    const heading = creating ? 'New investment transaction' : 'Edit investment transaction';
    const brokerage = accounts.find((a) => a.id === accountId);
    const line = [brokerage?.name, brokerage?.currencyCode].filter((s): s is string => Boolean(s)).join(' · ');
    const retryable = editor.editFailure === 'read';
    return (
        <HostStateSheet
            heading={heading}
            subtitle={line}
            headerClose={false}
            onClose={close}
            confirm={retryable
                ? {
                    label: 'Retry',
                    pendingLabel: 'Retrying…',
                    onClick: editor.retryRead,
                    pending: editor.retryingRead,
                }
                : undefined}
        >
            <div className="p-4">
                {editor.editFailure !== null ? (
                    <p role="alert" className="text-base text-state-danger">
                        {editor.editFailure === 'read'
                            ? 'The transaction could not be read.'
                            : ACCEPT_NOT_EDITABLE}
                    </p>
                ) : (
                    <p className="text-base text-text-muted">Loading…</p>
                )}
            </div>
        </HostStateSheet>
    );
}
