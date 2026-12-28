import { useQuery, useQueryClient } from '@tanstack/react-query';

import {
    deleteNotificationSubscriber,
    fetchNotificationProviders,
    fetchNotificationSubscribers,
    fetchSystemEvents,
} from '@/lib/api';
import { useMutation } from '@/lib/mutation';

const PROVIDERS_KEY = ['admin-notification-providers'] as const;
const SUBSCRIBERS_KEY = ['admin-notification-subscribers'] as const;
const EVENTS_KEY = ['admin-system-events'] as const;

/**
 * Every notification topic, mirroring the API's `NotificationTopics.All`. A target with no topic
 * filter receives every topic EXCEPT `upgrade`, which a target receives only by naming it (ADR-0110),
 * so opting in means sending the full list with it. Keep in step with the API; `NotificationTopicsTests`
 * pins the API side, and the opt-in test here pins what the panel sends.
 */
export const ALL_TOPICS = ['backup', 'snapshot', 'sync', 'quotes', 'consistency', 'scheduler', 'upgrade'] as const;

/** A target's topics in words: the full list reads as "all topics", upgrade notices included. */
export function describeTopics(topics: readonly string[] | null | undefined): string {
    if (!topics || topics.length === 0) return 'all topics';
    if (ALL_TOPICS.every((t) => topics.includes(t))) return 'all topics, upgrade notices included';
    return topics.join(', ');
}

/**
 * The deployment's delivery targets (ADR-0096): the three reads the Notifications section draws, in
 * both layouts, and the one write that is not an add, Remove. A removal acts at once, with no
 * confirmation, as the desktop's does.
 *
 * `uncovered` names the jobs nothing is watching for. A failed subscribers read leaves `coverage`
 * empty, so `uncovered` is empty and the banner would simply vanish: the strongest possible claim
 * ("everything is watched") made on no data at all. The caller says what happened instead, gated on
 * there being no data rather than on `isError` alone (a failed background refetch keeps the last
 * good response, and downgrading a known "nothing is watching backups" to "unknown right now" hides a
 * real warning behind a transient one).
 */
export function useNotificationTargets() {
    const queryClient = useQueryClient();
    const providers = useQuery({
        queryKey: PROVIDERS_KEY,
        queryFn: fetchNotificationProviders,
        retry: false,
    });
    const subscribers = useQuery({
        queryKey: SUBSCRIBERS_KEY,
        queryFn: fetchNotificationSubscribers,
        retry: false,
    });
    const events = useQuery({
        queryKey: EVENTS_KEY,
        queryFn: fetchSystemEvents,
        retry: false,
    });

    const invalidate = () => {
        queryClient.invalidateQueries({ queryKey: SUBSCRIBERS_KEY });
        queryClient.invalidateQueries({ queryKey: EVENTS_KEY });
    };

    const remove = useMutation({
        mutationFn: (id: string) => deleteNotificationSubscriber(id),
        onSuccess: invalidate,
    });

    const coverage = subscribers.data?.monitorCoverage ?? {};
    const uncovered = Object.keys(coverage).filter((m) => !coverage[m]).sort();

    return { providers, subscribers, events, invalidate, remove, coverage, uncovered };
}
