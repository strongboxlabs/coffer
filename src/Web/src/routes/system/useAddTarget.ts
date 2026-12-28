import { useRef, useState } from 'react';

import { createNotificationSubscriber } from '@/lib/api';
import { useMutation } from '@/lib/mutation';
import type { NotificationProvider } from '@/lib/types';

import { ALL_TOPICS } from './useNotificationTargets';

/** What the add form holds, and what a submit carries. */
export interface AddTargetValues {
    subscriberKey: string;
    url: string;
    minSeverity: string;
    /** The job a heartbeat target watches; ignored for a message target. */
    monitors: string;
    /** A message target opts in to upgrade notices; ignored for a heartbeat target. */
    upgradeNotices: boolean;
}

/** The request body an add sends: what the chosen provider can take, and nothing it cannot. */
export function addTargetBody(values: AddTargetValues, chosen: NotificationProvider | undefined) {
    return {
        subscriberKey: values.subscriberKey,
        url: values.url,
        // The default, not whatever was last picked while a message provider
        // was selected. The field is hidden for these, and storing a value the
        // operator cannot see and the router never reads is how a row starts
        // disagreeing with the screen that created it.
        minSeverity: chosen?.detectsAbsence ? 'warning' : values.minSeverity,
        // Sent only for a heartbeat provider; the API rejects it on a message
        // one, because a message target is bound to nothing.
        monitors: chosen?.detectsAbsence ? values.monitors : undefined,
        // Only a message target takes topics, and only an opted-in one needs them: with
        // none sent it hears every topic but upgrade notices.
        topics: !chosen?.detectsAbsence && values.upgradeNotices ? [...ALL_TOPICS] : undefined,
    };
}

/**
 * The add-a-target write and the desktop's add form (ADR-0096). The mutation takes the values it
 * sends, so the desktop's inline form (state below) and the phone's sheet (state of its own, handed
 * to `add.mutate(values)`) make the same request. The form's state lives here for the desktop: its
 * success clears the URL, which is a credential and write-only server-side, so leaving it in the form
 * is the only place it lingers; the phone's sheet closes and discards its own copy.
 *
 * `onAdded` is the owner's refresh of what the add changed (the targets and the events).
 */
export function useAddTarget({
    providers,
    onAdded,
}: {
    providers: readonly NotificationProvider[] | undefined;
    onAdded: () => void;
}) {
    const [subscriberKey, setSubscriberKey] = useState('');
    const [url, setUrl] = useState('');
    // An added target clears the URL, which leaves Add target disabled with
    // focus on it; focus goes to the URL field it waits on (ADR-0023 §L).
    const urlRef = useRef<HTMLInputElement>(null);
    const [minSeverity, setMinSeverity] = useState('warning');
    // The monitor a heartbeat target will watch. The list comes from the API's coverage
    // map rather than being hardcoded, so a new job appears without a UI change.
    const [monitors, setMonitors] = useState('');
    // Off by default and never carried over: an available release reaches a target only by this
    // being ticked for that target (ADR-0110).
    const [upgradeNotices, setUpgradeNotices] = useState(false);

    const chosen = providers?.find((p) => p.subscriberKey === subscriberKey);

    const add = useMutation({
        mutationFn: (values: AddTargetValues) =>
            createNotificationSubscriber(addTargetBody(
                values,
                providers?.find((p) => p.subscriberKey === values.subscriberKey),
            )),
        onSuccess: () => {
            // Clear the URL specifically: it is a credential, and it is write-only
            // server-side, so leaving it in the form is the only place it lingers.
            setUrl('');
            setUpgradeNotices(false);
            onAdded();
        },
        // What an add was called with carries the URL, and a mutation keeps its variables for its
        // garbage time once nothing observes it. Collected at once, rather than after the default five
        // minutes; a call that has gone through also drops them (`sendAdd`), since the form still
        // observes it (ADR-0135, defects fixed in the same change).
        gcTime: 0,
    });

    /**
     * Sends an add, and drops what it was called with once it has gone through. The desktop draws no
     * success state, and the phone's sheet closes, so nothing reads the finished call; `onDone` runs
     * first, for the caller's own step (the sheet closing). An add that fails keeps its call, for the
     * message it prints, until the next add or `add.reset()`.
     */
    const sendAdd = (values: AddTargetValues, onDone?: () => void) => add.mutate(values, {
        onSuccess: () => {
            onDone?.();
            add.reset();
        },
    });

    return {
        subscriberKey, setSubscriberKey,
        url, setUrl,
        urlRef,
        minSeverity, setMinSeverity,
        monitors, setMonitors,
        upgradeNotices, setUpgradeNotices,
        /** The provider picked in the desktop form, or undefined while none is. */
        chosen,
        /** Add target is unavailable until a subscriber and a URL are given. */
        addDisabled: subscriberKey === '' || url.trim() === '',
        add,
        sendAdd,
        /** Sends the desktop form's values. */
        submit: () => sendAdd({ subscriberKey, url, minSeverity, monitors, upgradeNotices }),
    };
}
