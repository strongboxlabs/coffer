import { useState } from 'react';
import { Plus } from 'lucide-react';

import { Button } from '@/components/ui/Button';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { Panel, PanelBody, PanelHead } from '@/components/ui/Panel';
import { cn } from '@/lib/cn';
import { formatLedgerDateTime } from '@/lib/dates';
import { errorMessage } from '@/lib/errorMessage';

import { AddTargetSheet, TargetCard } from '../../ledgers/phone/NotificationTargetParts';
import { useAddTarget } from '../useAddTarget';
import { describeTopics, useNotificationTargets } from '../useNotificationTargets';

/**
 * System, Notifications on a phone (ADR-0135 D1): the desktop's page over the same hooks
 * (`useNotificationTargets`, `useAddTarget`), in the desktop's words.
 *
 * The warnings come first: the amber "Nothing is watching for: …" with its paragraph, and the red
 * "Could not load delivery targets." state. Delivery targets are cards (`TargetCard`): the name with
 * its key, what it hears or watches, and how delivery is going. The URL a target was added with is
 * write-only and is never shown, so a card has no URL line. Remove acts at once, with no
 * confirmation, as the desktop's does. "Add a target" opens a full-height editor sheet
 * (`AddTargetSheet`); its values are handed to the same request the desktop's form sends, and the
 * sheet closes when it has gone through. Recent events follow as two-line rows.
 */
export function NotificationsPhone() {
    const { providers, subscribers, events, invalidate, remove, coverage, uncovered } = useNotificationTargets();
    const { add, sendAdd } = useAddTarget({ providers: providers.data, onAdded: invalidate });
    const [adding, setAdding] = useState(false);

    return (
        <div className="space-y-4">
            <header className="space-y-1">
                <h2 className="text-base font-semibold">Notifications</h2>
                <p className={cn('text-text-muted', PHONE_FIELD_TEXT.note)}>
                    Where this installation reports backups, snapshots and problems.
                </p>
            </header>

            {/* Gated on there being no data rather than on isError alone: a failed background refetch
                keeps the last good response, and downgrading a known "nothing is watching backups" to
                "unknown right now" hides a real warning behind a transient one. */}
            {subscribers.isError && subscribers.data === undefined ? (
                <div
                    role="alert"
                    className="rounded border border-state-danger/40 bg-state-danger-soft p-3 text-sm text-state-danger"
                >
                    <p className="font-medium">Could not load delivery targets.</p>
                    <p className={cn('mt-1', PHONE_FIELD_TEXT.note)}>
                        Whether anything is watching for silence is unknown right now —
                        this is not a statement that it is covered.
                    </p>
                </div>
            ) : uncovered.length > 0 ? (
                <div
                    role="alert"
                    className="rounded border border-state-warning/40 bg-state-warning-soft p-3 text-sm text-state-warning"
                >
                    <p className="font-medium">
                        Nothing is watching for: {uncovered.join(', ')}.
                    </p>
                    <p className={cn('mt-1', PHONE_FIELD_TEXT.note)}>
                        Named per job on purpose. One healthchecks URL is one check, so a
                        target watching backups says nothing about anything else — and a
                        message target says nothing at all when this install stops
                        running, which is the failure that goes unnoticed longest. Add a
                        heartbeat target bound to each job you want noticed.
                    </p>
                </div>
            ) : null}

            <Panel>
                <PanelHead>
                    <span className="font-medium">Delivery targets</span>
                </PanelHead>
                <PanelBody className="space-y-3">
                    {subscribers.isError ? (
                        <p role="alert" className="text-sm text-state-danger">
                            {errorMessage(subscribers.error, 'Could not load targets.')}
                        </p>
                    ) : null}
                    {subscribers.data?.subscribers.length === 0 ? (
                        <p className="text-sm text-text-muted">
                            No targets configured — nothing is being told anything.
                        </p>
                    ) : null}
                    {subscribers.data?.subscribers.map((s) => (
                        <TargetCard
                            key={s.id}
                            target={s}
                            // Two different kinds of target, described in their own terms: a
                            // dead-man's switch is not routed by severity or topic.
                            detail={s.monitors
                                ? `watches ${s.monitors} · pings on success, /fail on failure`
                                : `at ${s.minSeverity} and above · ${describeTopics(s.topics)}`}
                            onRemove={() => remove.mutate(s.id)}
                            removePending={remove.isPending}
                        />
                    ))}
                </PanelBody>
            </Panel>

            <Button
                variant="secondary"
                size="touch"
                className="w-full"
                onClick={() => {
                    add.reset();
                    setAdding(true);
                }}
            >
                <Plus className="size-icon-md" aria-hidden />
                Add a target
            </Button>

            <Panel>
                <PanelHead>
                    <span className="font-medium">Recent events</span>
                </PanelHead>
                <PanelBody>
                    {/* Three states, kept apart on purpose: a failed query must not look like a quiet install. */}
                    {events.isPending ? (
                        <p className="text-sm text-text-muted">Loading…</p>
                    ) : events.isError ? (
                        <p role="alert" className="text-sm text-state-danger">
                            Could not load recent events. This is not saying the install
                            has been quiet — it means the list could not be fetched.
                        </p>
                    ) : events.data.length === 0 ? (
                        <p className="text-sm text-text-muted">Nothing recorded yet.</p>
                    ) : (
                        <ul className="space-y-2 text-sm">
                            {events.data.slice(0, 20).map((e) => (
                                <li key={e.id} className="border-b border-border pb-2 last:border-0 last:pb-0">
                                    <p className="flex flex-wrap items-baseline gap-x-2">
                                        <time dateTime={e.occurredAt} className="tabular-nums text-text-muted">
                                            {formatLedgerDateTime(e.occurredAt)}
                                        </time>
                                        <span
                                            className={
                                                e.severity === 'critical'
                                                    ? 'text-state-danger'
                                                    : e.severity === 'warning'
                                                      ? 'text-state-warning'
                                                      : 'text-text-muted'
                                            }
                                        >
                                            {e.severity}
                                        </span>
                                        <span className="text-text-muted">{e.topic}</span>
                                    </p>
                                    <p>{e.summary}</p>
                                </li>
                            ))}
                        </ul>
                    )}
                </PanelBody>
            </Panel>

            {adding ? (
                <AddTargetSheet
                    variant="system"
                    providers={providers.data}
                    watchLabel={(m) => `${m}${coverage[m] ? ' (already watched)' : ''}`}
                    pending={add.isPending}
                    error={add.isError ? errorMessage(add.error, 'Could not add the target.') : null}
                    onSubmit={(values) => sendAdd(values, () => setAdding(false))}
                    // A refused add kept the URL it was called with for the message; closing drops it.
                    onClose={() => {
                        add.reset();
                        setAdding(false);
                    }}
                />
            ) : null}
        </div>
    );
}
