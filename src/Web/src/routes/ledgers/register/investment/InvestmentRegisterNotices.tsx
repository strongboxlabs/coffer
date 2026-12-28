import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import type { ModalPlacement } from '@/components/ui/Modal';

import type { InvestmentRegisterActions } from './useInvestmentRegisterActions';

/**
 * The dialogs that tell a reader a write of this register came to nothing, or to less than
 * asked: an Accept the server refused, a delete it refused, a selection that changed
 * under the reader, and what a bulk Accept left in the queue. Each shows once and is
 * dismissed with OK. Their open state and words are the actions', so every surface that
 * lists this register says the same things; `placement` is the one thing a surface
 * chooses (the phone's are sheets).
 */
export function InvestmentRegisterNotices({
    actions,
    placement,
}: {
    actions: Pick<
        InvestmentRegisterActions,
        | 'acceptError' | 'clearAcceptError'
        | 'deleteError' | 'clearDeleteError'
        | 'staleSelectionNotice' | 'dismissStaleSelection'
        | 'recovery'
    >;
    placement?: ModalPlacement;
}) {
    const { recovery } = actions;
    return (
        <>
            {actions.acceptError !== null ? (
                <ConfirmDialog
                    open
                    title="Couldn't accept this transaction"
                    body={actions.acceptError}
                    confirmLabel="OK"
                    variant="neutral"
                    placement={placement}
                    onConfirm={actions.clearAcceptError}
                    onCancel={actions.clearAcceptError}
                />
            ) : null}
            {actions.deleteError !== null ? (
                <ConfirmDialog
                    open
                    title="Couldn't delete this row"
                    body={actions.deleteError}
                    confirmLabel="OK"
                    variant="neutral"
                    placement={placement}
                    onConfirm={actions.clearDeleteError}
                    onCancel={actions.clearDeleteError}
                />
            ) : null}
            {actions.staleSelectionNotice !== null ? (
                <ConfirmDialog
                    open
                    title="The selection is out of date"
                    body={actions.staleSelectionNotice}
                    confirmLabel="OK"
                    variant="neutral"
                    placement={placement}
                    onConfirm={actions.dismissStaleSelection}
                    onCancel={actions.dismissStaleSelection}
                />
            ) : null}
            {recovery.acceptNotice !== null ? (
                <ConfirmDialog
                    open
                    title="Accept"
                    body={recovery.acceptNotice}
                    confirmLabel="OK"
                    variant="neutral"
                    placement={placement}
                    onConfirm={recovery.dismissAcceptNotice}
                    onCancel={recovery.dismissAcceptNotice}
                />
            ) : null}
        </>
    );
}
