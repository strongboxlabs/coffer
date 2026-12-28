import { useState } from 'react';
import { Link, useParams } from '@tanstack/react-router';
import { Plus } from 'lucide-react';

import { Button } from '@/components/ui/Button';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { Panel, PanelBody, PanelHead } from '@/components/ui/Panel';
import { cn } from '@/lib/cn';
import { formatLedgerDateTime } from '@/lib/dates';
import { errorMessage } from '@/lib/errorMessage';
import type { NotificationSubscriber } from '@/lib/types';

import { AddTargetSheet, TargetCard } from '../../phone/NotificationTargetParts';
import { PhoneFieldScope } from '../../phone/PhoneFieldScope';
import { SUBJECT_WORDS, eventTone, monitorLabel } from '../notificationsModel';
import { useLedgerNotifications } from '../useLedgerNotifications';

const NOTE = PHONE_FIELD_TEXT.note;

/** A warning card, in the desktop's amber. */
const WARNING_CARD = 'rounded border border-state-warning/40 bg-state-warning-soft p-2.5 text-state-warning';

/**
 * Where General is reached from a viewer's "Details" link on a phone: with nothing written the phone
 * lands on the Settings index, so the section is named (ADR-0135 D1).
 */
const VIEWER_SEARCH = { tab: 'general' } as const;

/**
 * Settings, Notifications on a phone (ADR-0135 D1): the desktop panel's other drawing over
 * `useLedgerNotifications`, in the desktop's words. Where events go (the paragraph and the three amber
 * warnings), My targets as cards that say what each hears or watches, Add a target (an owner's: a
 * full-height sheet, `AddTargetSheet variant="ledger"`, which keeps this form's Name field and has no
 * upgrade-notices box), and Recent problems with its "N open" pill.
 *
 * Remove acts at once, owner only, with no confirmation, as the desktop's does. Someone who is not an
 * owner reads the targets and is told who can change them. Each unresolved drift finding carries its link
 * into General: "Check and repair" for a reader who can edit (it asks General to run the check), and
 * "Details" for a viewer, which names the General section.
 */
export function NotificationsPhone() {
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const {
        settings, providers, events, isOwner, warnings, openCount, openIsCritical, driftLink,
        add, sendAdd, remove, removeTarget,
    } = useLedgerNotifications(ledgerId, { viewerSearch: VIEWER_SEARCH });
    const [adding, setAdding] = useState(false);

    return (
        <PhoneFieldScope>
            <div className="space-y-4">
                <header className="space-y-1">
                    <h2 className="text-base font-semibold">Notifications</h2>
                    <p className={cn('text-text-muted', NOTE)}>
                        Where this ledger&apos;s activity and problems are reported.
                    </p>
                </header>

                {settings.isError ? (
                    <p role="alert" className="text-sm text-state-danger">
                        {errorMessage(settings.error, 'Could not load notification settings.')}
                    </p>
                ) : null}

                <Panel>
                    <PanelHead>
                        <span className="font-medium">Where events go</span>
                    </PanelHead>
                    <PanelBody className="space-y-3">
                        <p className="text-sm text-text-muted">
                            This ledger reports to its own targets only. To send several
                            ledgers to one place, add the same URL to each — every message
                            names the ledger it came from.
                        </p>
                        {/* Gated on having data, not on isError alone: a failed background refetch keeps the
                            last good response, and downgrading a known "nothing is watching" to "unknown"
                            hides a real warning behind a transient one. */}
                        {warnings.uncovered.length > 0 ? (
                            <p role="alert" className={cn(WARNING_CARD, NOTE)}>
                                Nothing is watching for: {warnings.uncovered.join(', ')}. If one of
                                these stops running, nobody will be told. Add a heartbeat
                                target bound to each job you want noticed.
                            </p>
                        ) : null}
                        {warnings.watchingNothing.length > 0 ? (
                            <p role="alert" className={cn(WARNING_CARD, NOTE)}>
                                Watching a job that is not scheduled:{' '}
                                {warnings.watchingNothing.join(', ')}. These checks will never be
                                pinged, so they stay at &quot;never&quot; and a heartbeat
                                service will eventually report them as down. Either turn the
                                job on or remove the switch.
                            </p>
                        ) : null}
                        {warnings.reportsNothing ? (
                            <p role="alert" className={cn(WARNING_CARD, NOTE)}>
                                This ledger currently reports nothing anywhere. Nobody will be
                                told if its scheduled jobs stop running or its projections
                                drift.
                            </p>
                        ) : null}
                    </PanelBody>
                </Panel>

                <Panel>
                    <PanelHead>
                        <span className="font-medium">My targets</span>
                    </PanelHead>
                    <PanelBody className="space-y-3">
                        {settings.data?.subscribers.length === 0 ? (
                            <p className="text-sm text-text-muted">None yet.</p>
                        ) : null}
                        {settings.data?.subscribers.map((s: NotificationSubscriber) => (
                            <TargetCard
                                key={s.id}
                                target={s}
                                // Two kinds of target, described in their own terms: a dead-man's switch is not
                                // routed by severity or topic, so it never says "at warning and above".
                                detail={s.monitors
                                    ? `watches ${monitorLabel(s.monitors)} · pings on success, /fail on failure`
                                    : `at ${s.minSeverity} and above`
                                      + (s.topics && s.topics.length > 0 ? ` · ${s.topics.join(', ')}` : ' · all topics')}
                                // The ledger panel draws no "delivering" line, only a failing target's.
                                showDelivered={false}
                                onRemove={isOwner ? () => removeTarget(s.id) : undefined}
                                removePending={remove.isPending}
                            />
                        ))}
                    </PanelBody>
                </Panel>

                {isOwner ? (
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
                ) : (
                    <p className="text-sm text-text-muted">
                        Only an owner of this ledger can add or remove where it reports.
                    </p>
                )}

                <Panel>
                    <PanelHead>
                        <span className="font-medium">Recent problems</span>
                        {/* Said only once the fetch has returned rows: a count is a claim, and a pending or
                            failed query has no standing to make one. */}
                        {!events.isError && events.data !== undefined && events.data.length > 0 ? (
                            openCount > 0 ? (
                                <span
                                    className={cn(
                                        'rounded border px-1.5 py-0.5 font-medium',
                                        NOTE,
                                        openIsCritical
                                            ? 'border-state-danger/40 bg-state-danger-soft text-state-danger'
                                            : 'border-state-warning/40 bg-state-warning-soft text-state-warning',
                                    )}
                                >
                                    {openCount} open
                                </span>
                            ) : (
                                <span className={cn('text-text-muted', NOTE)}>Nothing open</span>
                            )
                        ) : null}
                    </PanelHead>
                    <PanelBody>
                        {/* Warnings and problems only, and the copy says so: an empty list reads as "nothing
                            has happened" when it means "nothing has gone wrong". */}
                        {events.isError ? (
                            <p role="alert" className="text-sm text-state-danger">
                                Could not load recent problems. This is not saying there have
                                been none — it means the list could not be fetched.
                            </p>
                        ) : events.data === undefined ? (
                            <p className="text-sm text-text-muted">Loading…</p>
                        ) : events.data.length === 0 ? (
                            <p className="text-sm text-text-muted">
                                No warnings or problems recorded. Routine successes are not
                                listed here.
                            </p>
                        ) : (
                            <ul className="divide-y divide-border">
                                {events.data.map((e) => {
                                    const settled = e.resolvedAt !== null;
                                    return (
                                        <li key={e.id} className="space-y-1 py-3 first:pt-0 last:pb-0">
                                            {/* Line one: how bad, and which area, in words. The severity word is the raw
                                                value (`uppercase` is CSS only), and its colour drains on settle. */}
                                            <p className="flex flex-wrap items-baseline gap-x-2">
                                                <span
                                                    className={cn(
                                                        'text-[0.625rem] font-semibold uppercase tracking-wider',
                                                        eventTone(e),
                                                    )}
                                                >
                                                    {e.severity}
                                                </span>
                                                <span className={cn('text-text-subtle', NOTE)}>
                                                    {SUBJECT_WORDS[e.topic] ?? e.topic}
                                                </span>
                                            </p>
                                            <p
                                                className={cn(
                                                    'break-words text-[0.9375rem] leading-snug',
                                                    settled ? 'text-text-muted' : 'text-text',
                                                )}
                                            >
                                                {e.summary}
                                            </p>
                                            <div className={cn('flex flex-wrap items-center gap-x-3 text-text-muted', NOTE)}>
                                                <time dateTime={e.occurredAt} className="tabular-nums">
                                                    {formatLedgerDateTime(e.occurredAt)}
                                                </time>
                                                {e.resolvedAt ? (
                                                    // The word stays alone in its own element; the instant is a sibling.
                                                    <span className="inline-flex items-baseline gap-1 text-state-success">
                                                        <span>resolved</span>
                                                        <time dateTime={e.resolvedAt} className="tabular-nums text-text-muted">
                                                            {formatLedgerDateTime(e.resolvedAt)}
                                                        </time>
                                                    </span>
                                                ) : null}
                                                {/* An unresolved drift finding carries its own fix; only while unresolved,
                                                    and only a reader who can edit is offered the repair. */}
                                                {e.eventKey === 'consistency.drift' && !e.resolvedAt ? (
                                                    <Link
                                                        to="/ledgers/$ledgerId/settings"
                                                        params={{ ledgerId }}
                                                        search={driftLink.search as never}
                                                        className="inline-flex min-h-control-44px items-center font-medium text-accent underline underline-offset-2 hover:text-accent-hover"
                                                    >
                                                        {driftLink.label}
                                                    </Link>
                                                ) : null}
                                            </div>
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                        <p className={cn('mt-3 border-t border-border pt-2 text-text-muted', NOTE)}>
                            A list you have to open cannot tell you the app stopped running.
                            That is what a heartbeat target is for.
                        </p>
                    </PanelBody>
                </Panel>
            </div>

            {adding ? (
                <AddTargetSheet
                    variant="ledger"
                    providers={providers.data}
                    watchLabel={monitorLabel}
                    pending={add.isPending}
                    error={add.isError ? errorMessage(add.error, 'Could not add the target.') : null}
                    onSubmit={(values) => sendAdd({
                        subscriberKey: values.subscriberKey,
                        displayName: values.displayName,
                        url: values.url,
                        minSeverity: values.minSeverity,
                        monitors: values.monitors,
                    }, () => setAdding(false))}
                    // A refused add kept the URL it was called with for the message; closing drops it.
                    onClose={() => {
                        add.reset();
                        setAdding(false);
                    }}
                />
            ) : null}
        </PhoneFieldScope>
    );
}
