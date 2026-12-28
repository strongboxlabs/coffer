import type { ReminderSummary } from '@/lib/types';
import { formatLedgerDate } from '@/lib/dates';
import { formatSignedAmount } from '@/lib/money';
import { humanizeRrule } from '@/lib/recurrence';
import { estimateTitle, isEstimating } from '@/lib/reminderEstimate';
import { errorMessage } from '@/lib/errorMessage';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { Panel, PanelBody } from '@/components/ui/Panel';

import { ReminderEditorDialog } from './ReminderEditorDialog';
import {
    REMINDER_ACTION_FAILED, REMINDERS_LOAD_FAILED, SKIP_CONFIRM, skipConfirmBody, useRemindersList,
} from './useRemindersList';

/**
 * Reminders management list (ADR-0049 R1 + ADR-0051 R2 authoring) - one row per
 * series with the humanized recurrence, next-due, and signed amount (Moneydance
 * agenda parity), plus New / Edit / Skip-next / Disable-Enable.
 */
export function RemindersListPanel({ ledgerId, canEdit }: {
    ledgerId: string;
    /** Owner or editor: may create, edit, skip, disable and enable a series. A
     *  viewer reads the list and is offered none of them. */
    canEdit: boolean;
}) {
    const list = useRemindersList(ledgerId);
    const { query, reminders, busy, actionError, conflict, editor, skipTarget } = list;

    function renderBody() {
        if (query.isError) {
            return (
                <Panel className="border-state-danger/40 bg-state-danger-soft">
                    <PanelBody>
                        <p role="alert" className="text-sm text-state-danger">
                            {errorMessage(query.error, REMINDERS_LOAD_FAILED)}
                        </p>
                    </PanelBody>
                </Panel>
            );
        }
        if (query.isPending) {
            return <Panel><PanelBody><p className="text-sm text-text-subtle">Loading…</p></PanelBody></Panel>;
        }
        if (reminders.length === 0) {
            return (
                <EmptyState
                    message="No reminders yet."
                    hint={canEdit
                        ? 'Reminders post recurring transactions on a schedule. Import from Moneydance, or create one.'
                        : 'Reminders post recurring transactions on a schedule.'}
                    action={canEdit ? (
                        <Button type="button" variant="primary" size="sm" onClick={() => list.openEditor(null)}>
                            New reminder
                        </Button>
                    ) : undefined}
                />
            );
        }
        return (
            <ul className="space-y-2">
                {reminders.map((r) => (
                    <ReminderRow
                        key={r.id}
                        reminder={r}
                        canEdit={canEdit}
                        pending={busy}
                        onEdit={() => list.openEditor(r.id)}
                        onToggleActive={() => list.toggleActive(r)}
                        onSkipNext={() => list.requestSkip(r)}
                    />
                ))}
            </ul>
        );
    }

    return (
        <div className="space-y-2">
            <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-text">Reminders</h2>
                {canEdit ? (
                    <Button type="button" variant="secondary" size="sm" onClick={() => list.openEditor(null)}>
                        New reminder
                    </Button>
                ) : null}
            </div>

            {actionError !== null ? (
                <p role="alert" className="text-xs text-state-danger">
                    {errorMessage(actionError, REMINDER_ACTION_FAILED)}
                </p>
            ) : null}

            {renderBody()}

            {editor !== null ? (
                <ReminderEditorDialog
                    ledgerId={ledgerId}
                    reminderId={editor.id}
                    onClose={list.closeEditor}
                    onSaved={list.invalidate}
                />
            ) : null}

            <ConfirmDialog
                open={skipTarget !== null && skipTarget.nextDueDate !== null}
                title={SKIP_CONFIRM.title}
                body={skipConfirmBody(skipTarget)}
                confirmLabel={SKIP_CONFIRM.confirmLabel}
                isConfirming={list.skipPending}
                onConfirm={list.confirmSkip}
                onCancel={list.cancelSkip}
            />
            {conflict.dialog}
        </div>
    );
}

function ReminderRow({
    reminder, canEdit, pending, onEdit, onToggleActive, onSkipNext,
}: {
    reminder: ReminderSummary;
    /** A viewer's row reads, and offers no action. */
    canEdit: boolean;
    /** A change to a reminder is in flight: the row's buttons keep focus and
     *  refuse to act (pending.ts). */
    pending: boolean;
    onEdit: () => void;
    onToggleActive: () => void;
    onSkipNext: () => void;
}) {
    const r = reminder;
    return (
        <li className={`rounded border border-border bg-surface px-3 py-2.5 ${r.isActive ? '' : 'opacity-70'}`}>
            <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="flex items-center gap-2 text-sm font-medium">
                        <span className="truncate">{r.payee ?? 'Untitled reminder'}</span>
                        {!r.isActive ? (
                            <span className="shrink-0 rounded bg-surface-muted px-1.5 py-0.5 text-[0.625rem] uppercase tracking-wider text-text-muted">
                                Paused
                            </span>
                        ) : null}
                    </p>
                    <p className="text-xs text-text-muted">
                        {humanizeRrule(r.rrule, r.startDate)}
                        {r.nextDueDate !== null
                            ? <> · next {formatLedgerDate(r.nextDueDate)}</>
                            : null}
                        {r.origin === 'manual'
                            ? <> · Manual</>
                            : <> · Imported</>}
                    </p>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                    {/* An unposted amount is not news: muted, never red or
                        green (ADR-0023 §H), as on the home screen's Bills. It is in
                        its source account's currency; a series with no single
                        source has none, and its amount is a dash, never dollars. */}
                    <span className="font-mono text-sm tabular-nums text-text-muted">
                        {r.currencyCode
                            ? <>
                                {isEstimating(r) ? <span title={estimateTitle(r.estimate)}>≈</span> : null}
                                {formatSignedAmount(r.amount, r.currencyCode)}
                            </>
                            : '—'}
                    </span>
                    {canEdit ? (
                        <div className="flex items-center gap-1.5">
                            <Button type="button" variant="ghost" size="sm" pending={pending} onClick={onEdit}>
                                Edit
                            </Button>
                            {r.isActive && r.nextDueDate !== null ? (
                                <Button type="button" variant="ghost" size="sm" pending={pending} onClick={onSkipNext}>
                                    Skip next
                                </Button>
                            ) : null}
                            <Button type="button" variant="ghost" size="sm" pending={pending} onClick={onToggleActive}>
                                {r.isActive ? 'Disable' : 'Enable'}
                            </Button>
                        </div>
                    ) : null}
                </div>
            </div>
        </li>
    );
}
