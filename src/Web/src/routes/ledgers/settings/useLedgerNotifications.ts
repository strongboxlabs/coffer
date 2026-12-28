import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import {
    createLedgerNotificationSubscriber,
    deleteLedgerNotificationSubscriber,
    fetchLedgerEvents,
    fetchLedgerNotificationProviders,
    fetchLedgerNotifications,
} from '@/lib/api';
import { useMutation } from '@/lib/mutation';
import { useLedgerRole } from '@/lib/useLedgerRole';
import { driftLink } from './notificationsModel';

/** What the add form holds, and what a submit carries to the request. */
export interface AddLedgerTargetValues {
    subscriberKey: string;
    displayName: string;
    url: string;
    minSeverity: string;
    /** The job a heartbeat target watches; ignored for a message target. */
    monitors: string;
}

/**
 * Per-ledger notifications (ADR-0096): adopt the deployment's targets, or name this
 * ledger's own. The read and write model of the desktop's panel and the phone's section.
 *
 * Ledger-scoped and grant-gated, unlike the System → Notifications tab. A ledger
 * holder decides where THEIR events go without being an admin and without seeing the
 * deployment's targets — which is the practical payoff of the scope split.
 *
 * "Own" with nothing configured is silence, deliberately. There is no third "none"
 * mode because that state already exists, and two ways to say one thing is one too
 * many.
 *
 * `viewerSearch` is what a viewer's "Details" link writes (see {@link driftLink}).
 */
export function useLedgerNotifications(
    ledgerId: string,
    { viewerSearch }: { viewerSearch?: Parameters<typeof driftLink>[1] } = {},
) {
    const queryClient = useQueryClient();
    const key = ['ledger-notifications', ledgerId] as const;

    const settings = useQuery({
        queryKey: key,
        queryFn: () => fetchLedgerNotifications(ledgerId),
        retry: false,
    });
    const providers = useQuery({
        queryKey: ['ledger-notification-providers', ledgerId],
        queryFn: () => fetchLedgerNotificationProviders(ledgerId),
        retry: false,
    });
    const invalidate = () => queryClient.invalidateQueries({ queryKey: key });
    // Where a ledger's events go is its owners' to change (FU-095); the API refuses an
    // editor, so the controls are not offered to one. Everyone with access still reads.
    // A repair is a write, so the drift finding's fix is offered to whoever can edit.
    const { isOwner, canEdit } = useLedgerRole(ledgerId);

    const [subscriberKey, setSubscriberKey] = useState('');
    const [displayName, setDisplayName] = useState('');
    const [url, setUrl] = useState('');
    const [minSeverity, setMinSeverity] = useState('warning');
    // Which job a dead-man's switch on THIS ledger watches. Same rule as the
    // deployment surface: its URL is one check, so it must name one.
    const [monitors, setMonitors] = useState('');

    const providerOf = (key: string) => providers.data?.find((p) => p.subscriberKey === key);

    // The add takes the values it sends, so the desktop's inline form (state below) and the phone's
    // sheet (state of its own, handed to `sendAdd`) make the same request.
    const add = useMutation({
        mutationFn: (values: AddLedgerTargetValues) =>
            createLedgerNotificationSubscriber(ledgerId, {
                subscriberKey: values.subscriberKey,
                // Without it the API falls back to the subscriber key, so every target
                // a ledger owner creates is called "webhook" — and with one selectable
                // provider that makes the list useless for the one operation it
                // offers, deleting the right row.
                displayName: values.displayName.trim() || undefined,
                url: values.url,
                // The default, not whatever was last picked while a message provider was
                // selected. The field is hidden for a heartbeat, and storing a value the
                // owner cannot see and the router never reads is how a row starts
                // disagreeing with the screen that created it. Mirrors the deployment
                // panel.
                minSeverity: providerOf(values.subscriberKey)?.detectsAbsence ? 'warning' : values.minSeverity,
                monitors: providerOf(values.subscriberKey)?.detectsAbsence ? values.monitors : undefined,
            }),
        onSuccess: () => {
            setUrl('');
            setDisplayName('');
            invalidate();
        },
        // What an add was called with carries the URL, which is write-only server-side, and a mutation keeps
        // its variables for its garbage time once nothing observes it. Collected at once, rather than after
        // the default five minutes; a call that has gone through also drops them (`sendAdd`), since the form
        // still observes it (ADR-0135, defects fixed in the same change).
        gcTime: 0,
    });
    /**
     * Sends an add, and drops what it was called with once it has gone through. The desktop draws no
     * success state, and the phone's sheet closes, so nothing reads the finished call; `onDone` runs
     * first, for the caller's own step (the sheet closing). An add that fails keeps its call, for the
     * message it prints, until the next add or `add.reset()`.
     */
    const sendAdd = (values: AddLedgerTargetValues, onDone?: () => void) => add.mutate(values, {
        onSuccess: () => {
            onDone?.();
            add.reset();
        },
    });
    const remove = useMutation({
        mutationFn: (id: string) => deleteLedgerNotificationSubscriber(ledgerId, id),
        onSuccess: invalidate,
    });

    // What this ledger has actually been told about lately. Read-only over rows the
    // publisher already wrote — no new delivery, no new subscriber.
    const events = useQuery({
        queryKey: ['ledger-events', ledgerId],
        queryFn: () => fetchLedgerEvents(ledgerId),
        // Same as the two queries above, and for a reason this one felt: without it a
        // failed fetch spends the whole retry window showing "Loading…", so the
        // role="alert" branch that distinguishes a broken request from a quiet ledger
        // is correct and effectively delayed.
        retry: false,
    });

    // "Is anything wrong RIGHT NOW" is the question this panel is opened to ask, and a
    // flat chronological list cannot answer it — a drift fixed last week and one raised
    // a minute ago are the same row shape. Counted here so the panel head can answer it
    // before the reader starts reading rows.
    const openProblems = (events.data ?? []).filter((e) => e.resolvedAt === null);
    const openCount = openProblems.length;
    // One critical among four warnings must not be reported in amber.
    const openIsCritical = openProblems.some((e) => e.severity === 'critical');

    const coverage = settings.data?.monitorCoverage ?? {};
    const uncovered = Object.keys(coverage)
        .filter((m) => !coverage[m])
        .sort();

    // The inverse of `uncovered`, and not derivable from it. Coverage is keyed on the
    // jobs this ledger RUNS, so a switch bound to a job that is switched off matches no
    // key and appears nowhere above: bound, never pinged, with nothing on this page
    // saying why. This list names that state.
    const watchingNothing = settings.data?.monitorsWatchingNothing ?? [];

    const chosen = providerOf(subscriberKey);

    return {
        settings, providers, events,
        isOwner, canEdit,
        subscribers: settings.data?.subscribers ?? [],
        /**
         * The three warnings over "Where events go". The first two are gated on having data, not on
         * isError alone: React Query sets isError on a failed background refetch while data still holds
         * the last good response, and downgrading a known problem to "unknown" hides a real warning
         * behind a transient one. The third is a fact (no targets), distinguished from a failed load.
         */
        warnings: {
            uncovered: settings.data !== undefined ? uncovered : [],
            watchingNothing: settings.data !== undefined ? watchingNothing : [],
            reportsNothing: !settings.isError && settings.data?.subscribers.length === 0,
        },
        openCount, openIsCritical,
        /** An unresolved drift finding's link into General, by the reader's role. */
        driftLink: driftLink(canEdit, viewerSearch),
        // The add form.
        subscriberKey, setSubscriberKey,
        displayName, setDisplayName,
        url, setUrl,
        minSeverity, setMinSeverity,
        monitors, setMonitors,
        /** The provider picked, or undefined while none is. */
        chosen,
        // Copied from the desktop's Add target, whole: a heartbeat with no job chosen is still enabled.
        addDisabled: subscriberKey === '' || url.trim() === '',
        add,
        sendAdd,
        /** Sends the desktop form's values. */
        submit: () => sendAdd({ subscriberKey, displayName, url, minSeverity, monitors }),
        remove,
        removeTarget: (id: string) => remove.mutate(id),
    };
}
