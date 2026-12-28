import type { SystemEvent } from '@/lib/types';

/**
 * `NotificationTopics` (src/Api/Notifications/NotificationEvent.cs:40-51) in English.
 *
 * The API's vocabulary is a contract, not prose: a subscriber filters on `consistency`
 * and `consistency.drift` keys the repair link in the events list, so the translation
 * happens here at the point of reading rather than at the API, where renaming would
 * break both. An unrecognised topic renders exactly as the API sent it — a subject this
 * build has not been taught should look unfamiliar, not invisible.
 */
export const SUBJECT_WORDS: Record<string, string> = {
    backup: 'Backups',
    snapshot: 'Snapshots',
    sync: 'Account sync',
    quotes: 'Price quotes',
    consistency: 'Data consistency',
    scheduler: 'Scheduled jobs',
};

/**
 * What a job monitor's run covers, where its name alone does not say. The name stays the
 * API's key (a switch is stored and matched on it); this only adds the reading. The quote
 * refresh is the one that needs it: exchange rates and benchmarks ride that job (ADR-0114
 * D11), so its switch is the one that watches them, and nothing in "quote-refresh" says so.
 */
const MONITOR_COVERS: Record<string, string> = {
    'quote-refresh': 'prices, exchange rates, benchmarks',
};

export function monitorLabel(monitor: string): string {
    const covers = MONITOR_COVERS[monitor];
    return covers ? `${monitor} — ${covers}` : monitor;
}

/**
 * The colour of a problem's severity word. Colour drains on settle rather than striking the
 * row out: scanning the severity column, colour means STILL OPEN, so settling a problem
 * removes it from the scan without removing it from the list. The third branch is
 * unreachable while the endpoint filters `info` out, and keeps an info row from being painted
 * amber the day that filter is loosened.
 */
export function eventTone(e: SystemEvent): string {
    if (e.resolvedAt !== null) return 'text-text-subtle';
    if (e.severity === 'critical') return 'text-state-danger';
    if (e.severity === 'warning') return 'text-state-warning';
    return 'text-text-muted';
}

/** Where General is reached from a row's link: the search the route takes. */
export type GeneralSearch = { check: true } | { tab: 'general' } | Record<string, never>;

/**
 * An unresolved drift finding's link into General. Only a reader who can edit is offered the
 * repair: "Check and repair" runs the check on arrival (`check`). A viewer's link reads
 * "Details" and leads to General without it, as the Overview's Problems does. The layout names
 * what a link to General with no check writes (`viewerSearch`): nothing on the desktop, where
 * General is the tab a missing one means, and `{ tab: 'general' }` on the phone, where nothing
 * written means the Settings index.
 */
export function driftLink(
    canEdit: boolean,
    viewerSearch: Record<string, never> | { tab: 'general' } = {},
): { search: GeneralSearch; label: string } {
    return canEdit
        ? { search: { check: true }, label: 'Check and repair' }
        : { search: viewerSearch, label: 'Details' };
}
