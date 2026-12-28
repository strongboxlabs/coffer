import { useState } from 'react';

import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import type { ContextMenuItem } from '@/components/ui/ContextMenu';
import { EmptyState } from '@/components/ui/EmptyState';
import { Button } from '@/components/ui/Button';
import { errorMessage } from '@/lib/errorMessage';
import type { ReminderSummary } from '@/lib/types';

import { ActionsSheet } from '../../phone/ActionsSheet';
import {
    REMINDER_ACTION_FAILED, REMINDERS_LOAD_FAILED, SKIP_CONFIRM, skipConfirmBody, type useRemindersList,
} from '../useRemindersList';
import { canSkipNext, seriesName } from './reminderPhoneFacts';
import { SeriesCard } from './SeriesCard';

/**
 * The List tab on a phone: one card per series in the API's order (no sort, filter, search or
 * grouping: ADR-0134 C17), whose tap opens an actions sheet with the desktop row's buttons as items in
 * the desktop's order and words, `Edit`, `Skip next` (an active series with a next due date)
 * and `Disable` or `Enable`. Skip next asks first, in the desktop's own confirmation, drawn as
 * a sheet. A viewer's cards are plain text and offer no item.
 *
 * Every read, write and bit of state is `useRemindersList`'s (the desktop panel's hook): the
 * page owns it, because the editor and the version-conflict dialog it opens are the page's.
 * An empty list says what the desktop says, with its own New reminder button; the floating
 * pill is the page's and is not drawn then, so there is one of them.
 */
export function RemindersListPhone({ list, canEdit }: {
    list: ReturnType<typeof useRemindersList>;
    /** Owner or editor: may create, edit, skip, disable and enable a series. */
    canEdit: boolean;
}) {
    const { query, reminders, busy, actionError, skipTarget } = list;
    const [acting, setActing] = useState<ReminderSummary | null>(null);

    // The desktop row's three buttons, in its order and words; the sheet closes, then the item runs.
    const itemsFor = (r: ReminderSummary): ContextMenuItem[] => {
        const out: ContextMenuItem[] = [
            { id: 'edit', label: 'Edit', onSelect: () => list.openEditor(r.id) },
        ];
        if (canSkipNext(r)) {
            out.push({ id: 'skip-next', label: 'Skip next', onSelect: () => list.requestSkip(r) });
        }
        out.push({
            id: 'toggle-active',
            label: r.isActive ? 'Disable' : 'Enable',
            onSelect: () => list.toggleActive(r),
        });
        return out;
    };

    function renderBody() {
        if (query.isError) {
            return (
                <div className="rounded border border-state-danger/40 bg-state-danger-soft px-3 py-2.5">
                    <p role="alert" className="text-sm text-state-danger">
                        {errorMessage(query.error, REMINDERS_LOAD_FAILED)}
                    </p>
                </div>
            );
        }
        if (query.isPending) {
            return (
                <div className="rounded border border-border bg-surface px-3 py-2.5">
                    <p className="text-sm text-text-subtle">Loading…</p>
                </div>
            );
        }
        if (reminders.length === 0) {
            return (
                <EmptyState
                    message="No reminders yet."
                    hint={canEdit
                        ? 'Reminders post recurring transactions on a schedule. Import from Moneydance, or create one.'
                        : 'Reminders post recurring transactions on a schedule.'}
                    action={canEdit ? (
                        <Button type="button" variant="primary" size="lg" onClick={() => list.openEditor(null)}>
                            New reminder
                        </Button>
                    ) : undefined}
                />
            );
        }
        return (
            <ul className="space-y-2">
                {reminders.map((r) => (
                    <SeriesCard
                        key={r.id}
                        reminder={r}
                        pending={busy}
                        onOpen={canEdit ? () => setActing(r) : null}
                    />
                ))}
            </ul>
        );
    }

    return (
        <div className="space-y-2">
            {actionError !== null ? (
                <p role="alert" className="text-[0.8125rem] text-state-danger">
                    {errorMessage(actionError, REMINDER_ACTION_FAILED)}
                </p>
            ) : null}

            {renderBody()}

            {acting !== null ? (
                <ActionsSheet title={seriesName(acting)} items={itemsFor(acting)} onClose={() => setActing(null)} />
            ) : null}

            <ConfirmDialog
                open={skipTarget !== null && skipTarget.nextDueDate !== null}
                placement="sheet"
                title={SKIP_CONFIRM.title}
                body={skipConfirmBody(skipTarget)}
                confirmLabel={SKIP_CONFIRM.confirmLabel}
                isConfirming={list.skipPending}
                onConfirm={list.confirmSkip}
                onCancel={list.cancelSkip}
            />
        </div>
    );
}
