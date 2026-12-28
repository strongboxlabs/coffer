import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { useParams } from '@tanstack/react-router';

import { formatBytes } from '@/lib/format';
import type { SnapshotSummary } from '@/lib/types';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import type { ContextMenuItem } from '@/components/ui/ContextMenu';
import { EmptyState } from '@/components/ui/EmptyState';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { Panel, PanelBody } from '@/components/ui/Panel';
import { useRowRemovalFocus } from '@/components/ui/rowRemovalFocus';
import { ScheduleControl } from '@/components/ScheduleControl';
import { cn } from '@/lib/cn';

import { PhoneKebab } from '../../home/phone/PhoneWidgetPanel';
import { ActionsSheet } from '../../phone/ActionsSheet';
import { PhoneFieldScope } from '../../phone/PhoneFieldScope';
import { deleteSnapshotBody, formatSnapshotDateTime } from '../snapshotModel';
import { useSnapshots } from '../useSnapshots';
import { CreateSnapshotSheet, RestoreSnapshotSheet } from './SnapshotSheets';

const NOTE = PHONE_FIELD_TEXT.note;

/**
 * Settings, Snapshots on a phone (ADR-0037 slice 2, ADR-0135 D1): the desktop panel's words and writes
 * over the same hooks (`useSnapshots`, `useCreateSnapshot`, `useRestoreSnapshot`), drawn as cards and
 * sheets. It is the section's body: the title bar, crumb and back chevron are the Settings page's.
 *
 * In the desktop's order: the intro (an editor's reads as the desktop's does, a viewer's is the short
 * one), the same-version note for an editor, the "Auto-snap paused" status, "+ Create snapshot" (48px;
 * at the cap of 5 it is off and the desktop's title is a hint line under it), the snapshots as cards
 * (a MANUAL or AUTO label, the size and schema lines, "Retired by an app upgrade" where it applies) each
 * with a 44px kebab, and the daily auto-snapshot (`ScheduleControl touch`) for an editor or owner.
 *
 * The kebab opens an actions sheet with what the reader may do, as the desktop's row does: Restore for
 * the owner alone and only where the snapshot can still be restored (omitted, not disabled, otherwise),
 * Delete for an owner or editor, with its confirm sheet. A viewer reads the list and has no kebab. Create
 * and Restore are sheets over their hooks (`SnapshotSheets`). Focus follows the rule of a list that
 * changes (ADR-0023 §L): a deleted card hands it to the next card's kebab, the previous one's or Create,
 * and a snapshot just made takes it when Create can no longer.
 */
export function SnapshotsPhone() {
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const {
        canEdit, isOwner, snapshots, loading, loadError, autoPaused, atCap, capHint,
        restoreTarget, setRestoreTarget, deleteTarget, setDeleteTarget, deleteError, deleting, confirmDelete,
        refreshAfterCreate, refreshAfterRestore, schedule,
    } = useSnapshots(ledgerId);

    const [createOpen, setCreateOpen] = useState(false);
    const [acting, setActing] = useState<SnapshotSummary | null>(null);

    // A deleted card takes its kebab with it: focus goes to the next card's kebab, the previous one's, or Create.
    const createRef = useRef<HTMLButtonElement | null>(null);
    const snapshotIds = useMemo(() => snapshots.map((s) => s.id), [snapshots]);
    const kebabOf = useRowRemovalFocus(snapshotIds, createRef);

    // A snapshot just made takes focus once the sheet has gone, when nothing else holds it: at the cap
    // Create is off by then and the sheet could not hand focus back to it.
    const [createdId, setCreatedId] = useState<string | null>(null);
    const createdKebab = useRef<HTMLButtonElement | null>(null);
    useEffect(() => {
        if (!createOpen && createdId !== null && document.activeElement === document.body) {
            createdKebab.current?.focus();
        }
    }, [createOpen, createdId, snapshots]);

    const itemsFor = (snap: SnapshotSummary): ContextMenuItem[] => [
        ...(snap.restorable && isOwner
            ? [{ id: 'restore', label: 'Restore', onSelect: () => setRestoreTarget(snap) }]
            : []),
        ...(canEdit
            ? [{ id: 'delete', label: 'Delete', danger: true, onSelect: () => setDeleteTarget(snap) }]
            : []),
    ];

    return (
        <PhoneFieldScope>
            <div className="space-y-4">
                <header className="space-y-1">
                    <h2 className="text-base font-semibold">Snapshots</h2>
                    <p className={cn('text-text-muted', NOTE)}>
                        {canEdit ? (
                            <>
                                Server-side checkpoints of this ledger's data. Create one
                                before a bulk edit or an import you might want to undo, or
                                schedule a daily auto-snapshot below. Up to 5 per ledger.
                            </>
                        ) : "Server-side checkpoints of this ledger's data. Up to 5 per ledger."}
                    </p>
                    {canEdit ? (
                        <p className={cn('text-text-muted', NOTE)}>
                            A snapshot can only be restored on the same app version that
                            made it — upgrading the app retires the snapshots taken
                            before it. To protect against an upgrade, take a{' '}
                            <strong className="font-medium text-text">backup</strong>{' '}
                            instead.
                        </p>
                    ) : null}
                </header>

                {autoPaused ? (
                    <div
                        role="status"
                        className={cn('rounded border border-state-warning/40 bg-state-warning-soft px-3 py-2 text-text', NOTE)}
                    >
                        <strong>Auto-snap paused.</strong> 5 manual snapshots fill the
                        pool{canEdit ? ' — delete one to resume scheduled auto-coverage.' : '.'}
                    </div>
                ) : null}

                {canEdit ? (
                    <div className="space-y-1.5">
                        <Button
                            ref={createRef}
                            type="button"
                            variant="primary"
                            size="touch"
                            className="w-full"
                            onClick={() => setCreateOpen(true)}
                            disabled={atCap}
                        >
                            + Create snapshot
                        </Button>
                        {capHint !== undefined ? (
                            <p className={cn('text-text-subtle', NOTE)}>{capHint}</p>
                        ) : null}
                    </div>
                ) : null}

                {loadError !== null ? (
                    <Panel className="border-state-danger/40 bg-state-danger-soft">
                        <PanelBody>
                            <p role="alert" className="text-sm text-state-danger">{loadError}</p>
                        </PanelBody>
                    </Panel>
                ) : null}

                {deleteError !== null ? (
                    <p role="alert" className={cn('text-state-danger', NOTE)}>{deleteError}</p>
                ) : null}

                {loading ? (
                    <Panel><PanelBody><p className="text-sm text-text-subtle">Loading…</p></PanelBody></Panel>
                ) : snapshots.length === 0 ? (
                    <EmptyState
                        message="No snapshots yet."
                        hint={canEdit ? (
                            <>
                                Tap <strong>+ Create snapshot</strong> to take one,
                                or enable a daily auto-snapshot below.
                            </>
                        ) : undefined}
                    />
                ) : (
                    <ul className="space-y-2">
                        {snapshots.map((snap) => (
                            <SnapshotCard
                                key={snap.id}
                                snapshot={snap}
                                canDelete={canEdit}
                                hasActions={itemsFor(snap).length > 0}
                                removalRef={kebabOf(snap.id)}
                                createdRef={snap.id === createdId ? createdKebab : undefined}
                                onOpenActions={() => setActing(snap)}
                            />
                        ))}
                    </ul>
                )}

                {canEdit ? (
                    <Panel>
                        <PanelBody>
                            <ScheduleControl
                                touch
                                queryKey={schedule.queryKey}
                                load={schedule.load}
                                save={schedule.save}
                                label={schedule.label}
                                note={schedule.note}
                            />
                        </PanelBody>
                    </Panel>
                ) : null}
            </div>

            {createOpen ? (
                <CreateSnapshotSheet
                    ledgerId={ledgerId}
                    onClose={() => setCreateOpen(false)}
                    onCreated={async (snapshot) => {
                        // The list is read again before the sheet closes, so the render that closes
                        // it draws the new card, and at the cap the disabled Create.
                        setCreatedId(snapshot.id);
                        await refreshAfterCreate();
                        setCreateOpen(false);
                    }}
                />
            ) : null}

            {acting !== null ? (
                <ActionsSheet
                    title={formatSnapshotDateTime(acting.createdAt)}
                    items={itemsFor(acting)}
                    onClose={() => setActing(null)}
                />
            ) : null}

            {restoreTarget !== null ? (
                <RestoreSnapshotSheet
                    ledgerId={ledgerId}
                    snapshot={restoreTarget}
                    onClose={() => setRestoreTarget(null)}
                    onRestored={() => {
                        setRestoreTarget(null);
                        refreshAfterRestore();
                    }}
                />
            ) : null}

            <ConfirmDialog
                open={deleteTarget !== null}
                placement="sheet"
                variant="danger"
                title="Delete snapshot?"
                body={deleteTarget !== null ? deleteSnapshotBody(deleteTarget) : ''}
                confirmLabel="Delete"
                isConfirming={deleting}
                onConfirm={confirmDelete}
                onCancel={() => setDeleteTarget(null)}
            />
        </PhoneFieldScope>
    );
}

/**
 * One snapshot: the desktop's kind icon, its time and MANUAL or AUTO label, its note (or "System-generated"
 * for an automatic one with none), the size and schema lines, and "Retired by an app upgrade" where it can
 * no longer be restored. The kebab is 44px; a reader with nothing to do to the card has none.
 */
function SnapshotCard({
    snapshot, canDelete, hasActions, removalRef, createdRef, onOpenActions,
}: {
    snapshot: SnapshotSummary;
    canDelete: boolean;
    hasActions: boolean;
    /** The list's ref for this card's kebab (useRowRemovalFocus). */
    removalRef: (el: HTMLElement | null) => void;
    /** Given the kebab of the snapshot just made. */
    createdRef?: MutableRefObject<HTMLButtonElement | null>;
    onOpenActions: () => void;
}) {
    const when = formatSnapshotDateTime(snapshot.createdAt);
    const kebabRef = useCallback((el: HTMLButtonElement | null) => {
        removalRef(el);
        if (createdRef !== undefined) createdRef.current = el;
    }, [removalRef, createdRef]);
    return (
        <li className="flex items-start gap-2 rounded border border-border bg-surface py-2.5 pl-3 pr-1">
            <div className="flex min-w-0 flex-1 items-start gap-2.5 py-1">
                <KindIcon kind={snapshot.kind} />
                <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="text-[0.9375rem] font-medium leading-[1.45]">
                        {when}
                        <span className="ml-2 text-[0.8125rem] font-normal uppercase tracking-wider text-text-muted">
                            {snapshot.kind}
                        </span>
                    </p>
                    {snapshot.description !== null ? (
                        <p className="break-words text-[0.9375rem] text-text-muted">"{snapshot.description}"</p>
                    ) : snapshot.kind === 'auto' ? (
                        <p className={cn('text-text-subtle', NOTE)}>System-generated</p>
                    ) : null}
                    <p className={cn('text-text-subtle', NOTE)}>
                        {formatBytes(snapshot.contentSizeStored)} stored · schema {snapshot.schemaVersion}
                    </p>
                    {!snapshot.restorable ? (
                        <p className={cn('text-text-muted', NOTE)}>
                            Retired by an app upgrade — it can no longer be
                            restored.{canDelete ? ' Delete is still available.' : null}
                        </p>
                    ) : null}
                </div>
            </div>
            {hasActions ? (
                <PhoneKebab ref={kebabRef} label={`Actions for the snapshot from ${when}`} onOpen={onOpenActions} />
            ) : null}
        </li>
    );
}

function KindIcon({ kind }: { kind: 'auto' | 'manual' }) {
    return kind === 'auto' ? (
        <span
            title="Auto-snapshot (weekly)"
            className="mt-0.5 inline-flex size-icon-lg shrink-0 items-center justify-center rounded-full bg-surface-muted text-accent/80"
            aria-hidden
        >
            ◷
        </span>
    ) : (
        <span
            title="Manual snapshot"
            className="mt-0.5 inline-flex size-icon-lg shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent"
            aria-hidden
        >
            ✱
        </span>
    );
}
