import { useRef } from 'react';
import { useParams } from '@tanstack/react-router';

import { fetchSchedule, saveSchedule } from '@/lib/api';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { Panel, PanelBody, PanelHead } from '@/components/ui/Panel';
import { useRowRemovalFocus } from '@/components/ui/rowRemovalFocus';
import { ScheduleControl } from '@/components/ScheduleControl';
import { cn } from '@/lib/cn';
import { errorMessage } from '@/lib/errorMessage';
import type { SyncAllResultDto } from '@/lib/types';

import { DesktopOnlyNote } from '../../phone/DesktopOnlyNote';
import { PhoneFieldScope } from '../../phone/PhoneFieldScope';
import { syncAllSummaryModel } from '../feedModel';
import { useFeedConnections } from '../useFeedConnections';
import { ConnectionCard } from './ConnectionCard';

const NOTE = PHONE_FIELD_TEXT.note;

/**
 * Settings, Bank feeds on a phone (ADR-0135 D6): run and watch here, set up on the desktop layout. The
 * desktop panel's other drawing over `useFeedConnections`: the connections, Sync now, Sync all, the
 * schedule, Rename and Disconnect are the desktop's reads and writes, and none is copied here.
 *
 * What it draws, in the desktop's order and words: the heading with the desktop's first sentence (the
 * second tells an owner where to get a setup token, which a phone cannot use), Sync all at 48px with its
 * result card, "Sync automatically" for an owner or editor, then "Connect a new institution", which for an
 * owner is the desk-only note in place of the token field, and for anyone else the desktop's sentence
 * about who can connect. Then the connections as cards (`ConnectionCard`). A viewer reads the list only.
 *
 * Connecting, choosing what an account feeds, its Sync from day and Unmap are the desktop layout's
 * (ADR-0135 D6), so the note takes their place; the feed accounts are read-only rows.
 */
export function BankFeedsPhone() {
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const {
        connectionsQuery, connections, isOwner, canEdit, syncAllMutation,
        lastSync, syncNow, isSyncing, isDeleting, syncErrorOf, syncAll,
        pendingDelete, askDisconnect, cancelDisconnect, confirmDisconnect, disconnecting,
    } = useFeedConnections(ledgerId);

    // A disconnected connection takes its kebab with it: focus goes to the next card's kebab, the
    // previous one's, or the section itself, which holds no add control on a phone (ADR-0023 §L).
    const sectionRef = useRef<HTMLElement | null>(null);
    const kebabOf = useRowRemovalFocus(connections.map((c) => c.id), sectionRef);

    return (
        <PhoneFieldScope>
            <section ref={sectionRef} tabIndex={-1} className="space-y-4 focus-visible:outline-none">
                <header className="space-y-1">
                    <h2 className="text-base font-semibold">Bank feeds</h2>
                    <p className={cn('text-text-muted', NOTE)}>SimpleFIN connections for this ledger.</p>
                </header>

                {canEdit && connections.length > 0 ? (
                    <Button
                        type="button"
                        variant="secondary"
                        size="touch"
                        className="w-full"
                        onClick={syncAll}
                        pending={syncAllMutation.isPending}
                        pendingLabel="Syncing all…"
                    >
                        Sync all
                    </Button>
                ) : null}
                {syncAllMutation.isError ? (
                    <p
                        role="alert"
                        className={cn('rounded border border-state-danger/40 bg-state-danger-soft px-2.5 py-2 text-state-danger', NOTE)}
                    >
                        {errorMessage(syncAllMutation.error, 'Something went wrong.')}
                    </p>
                ) : null}
                {syncAllMutation.data ? <SyncAllSummary aggregate={syncAllMutation.data} /> : null}

                {canEdit ? (
                    <Panel>
                        <PanelHead>
                            <span className="text-base font-semibold">Sync automatically</span>
                        </PanelHead>
                        <PanelBody className="space-y-2">
                            <ScheduleControl
                                touch
                                queryKey={['schedule', ledgerId, 'feed-sync']}
                                load={() => fetchSchedule(ledgerId, 'feed-sync')}
                                save={(body) => saveSchedule(ledgerId, 'feed-sync', body)}
                                label="Sync every connection once a day"
                                note="skips connections that need reconnecting"
                            />
                            {/* Said, not implied: the scheduler stores an hour and a minute and always advances
                                by a day, so daily is all that can be expressed. */}
                            <p className={cn('text-text-muted', NOTE)}>
                                Once a day, at the time you pick. More frequent syncing is not
                                available yet. A connection that needs reconnecting is skipped
                                rather than retried, so it will not use up your bank&apos;s
                                patience — reconnect it here and the next run picks it up.
                            </p>
                        </PanelBody>
                    </Panel>
                ) : null}

                {isOwner ? (
                    <Panel>
                        <PanelHead>
                            <span className="text-base font-semibold">Connect a new institution</span>
                        </PanelHead>
                        <PanelBody>
                            <DesktopOnlyNote sentence="Connect banks and map accounts on the desktop layout." />
                        </PanelBody>
                    </Panel>
                ) : (
                    <p className="text-sm text-text-muted">
                        Only an owner of this ledger can connect or disconnect a bank, or choose
                        which accounts it feeds.
                        {/* Said only to whoever can: an editor syncs, a viewer does not. */}
                        {canEdit ? ' You can sync the connections that exist.' : null}
                    </p>
                )}

                <Panel>
                    <PanelHead>
                        <span className="text-base font-semibold">
                            {connections.length === 0
                                ? 'No connected institutions yet'
                                : `Connected (${connections.length})`}
                        </span>
                    </PanelHead>
                    <PanelBody>
                        {connectionsQuery.isPending ? (
                            <p className="text-sm text-text-subtle">Loading…</p>
                        ) : connectionsQuery.isError ? (
                            <p role="alert" className="text-sm text-state-danger">
                                {errorMessage(connectionsQuery.error, 'Something went wrong.')}
                            </p>
                        ) : connections.length === 0 ? (
                            <p className="text-sm text-text-subtle">
                                Connect an institution above to start syncing
                                transactions. Existing transactions you've
                                already imported from Moneydance will be
                                matched automatically when the first sync
                                runs.
                            </p>
                        ) : (
                            <ul className="space-y-3">
                                {connections.map((c) => (
                                    <ConnectionCard
                                        key={c.id}
                                        ref={kebabOf(c.id)}
                                        connection={c}
                                        canConfigure={isOwner}
                                        canSync={canEdit}
                                        syncing={isSyncing(c.id)}
                                        disconnecting={isDeleting(c.id)}
                                        lastSync={lastSync.get(c.id) ?? null}
                                        syncError={syncErrorOf(c.id)}
                                        onSync={() => syncNow(c.id)}
                                        onDisconnect={() => askDisconnect(c)}
                                    />
                                ))}
                            </ul>
                        )}
                    </PanelBody>
                </Panel>
            </section>

            <ConfirmDialog
                open={pendingDelete !== null}
                placement="sheet"
                variant="danger"
                title={`Disconnect ${pendingDelete?.institutionName ?? 'SimpleFIN'}?`}
                body="The connection will be removed and no further syncs will run. Already-imported transactions stay; you can reconnect later."
                confirmLabel="Disconnect"
                onCancel={cancelDisconnect}
                onConfirm={confirmDisconnect}
                isConfirming={disconnecting}
            />
        </PhoneFieldScope>
    );
}

/**
 * The ledger-wide sync's result, as the desktop's card: how many connections synced, how many were
 * skipped, what is new for review and still pending, and, on any failure, where to look.
 */
function SyncAllSummary({ aggregate }: { aggregate: SyncAllResultDto }) {
    const { completed, skipped, connectionsWord, totalForReview, totalStillPending, hadAnyFailure } =
        syncAllSummaryModel(aggregate);
    return (
        <div
            className={cn(
                'rounded border p-3 text-sm',
                hadAnyFailure
                    ? 'border-state-warning/40 bg-state-warning-soft text-state-warning'
                    : 'border-state-success/40 bg-state-success-soft text-state-success',
            )}
        >
            <p className="font-medium">
                Synced <strong>{completed}</strong>{' '}
                {connectionsWord}
                {skipped > 0 ? ` (${skipped} skipped)` : ''} —{' '}
                <strong>{totalForReview}</strong> new for review
                {totalStillPending > 0 ? (
                    <>
                        {', '}
                        <strong>{totalStillPending}</strong> still pending at the bank
                    </>
                ) : null}
                .
            </p>
            {hadAnyFailure ? (
                <p className={cn('mt-1', NOTE)}>
                    One or more connections need attention. Expand the
                    affected institutions below for details.
                </p>
            ) : null}
        </div>
    );
}
