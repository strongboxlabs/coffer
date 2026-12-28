import type { UpgradeAttempt, UpgradeStatus } from '@/lib/types';

// What both drawings of the Upgrade page (the desktop's panel and the phone's page, ADR-0135 D1)
// read off an upgrade attempt, apart from either drawing: whether it is under way, its steps, and
// which of the failure and result cards the page owes its reader.

/** How often the status is read while an upgrade is under way. The API goes down for part of every upgrade. */
export const UPGRADE_POLL_MS = 3000;

/** Whether an attempt is still running: the server is backing up, has handed over, or the host has started. */
export const isActive = (attempt: UpgradeAttempt | null | undefined): boolean =>
    attempt?.phase === 'backing-up' || attempt?.phase === 'requested' || attempt?.phase === 'started';

export type StepState = 'done' | 'now' | 'pending';

/**
 * One step of an attempt in progress. `lead` is the words set in bold at the front of `text`
 * ("The host is upgrading."), where a step has any.
 */
export interface UpgradeStep {
    state: StepState;
    lead?: string;
    text: string;
}

/** The steps of an attempt in progress. Each is read off the phase the server reports. */
export function steps(phase: UpgradeAttempt['phase']): UpgradeStep[] {
    const backingUp = phase === 'backing-up';
    const requested = phase === 'requested';
    return [
        { state: 'done', text: 'Passkey confirmed' },
        {
            state: backingUp ? 'now' : 'done',
            text: backingUp ? 'Taking a backup and checking it' : 'Backup taken and checked',
        },
        {
            state: backingUp ? 'pending' : requested ? 'now' : 'done',
            text: requested ? 'Handed to the host, waiting for it to pick the request up' : 'Request handed to the host',
        },
        {
            state: backingUp || requested ? 'pending' : 'now',
            lead: 'The host is upgrading.',
            text: 'Coffer restarts on the new version, then runs its migrations.',
        },
    ];
}

/**
 * Which cards the page shows for the attempt it was told about. `watched` and `sawBlocked` are what
 * this page has seen since it opened (`useUpgradeAttempt` keeps them), `dismissed` is the start time
 * of a failure the reader put away.
 */
export function attemptView(
    status: UpgradeStatus,
    seen: { dismissed: string | null; watched: boolean; sawBlocked: boolean },
) {
    const attempt = status.attempt;
    // A failed attempt that changed nothing can be put away to try again. Keyed on its start so a new
    // attempt is never hidden by an earlier dismissal.
    const shown = attempt !== null && attempt.startedAtUtc !== seen.dismissed ? attempt : null;
    // A failure past the first change is shown to everyone while the host still refuses new
    // upgrades (it says so in its heartbeat, and clears that on `ack`), and otherwise to the page that
    // watched it. It never hides the release card: Check now stays, and the upgrade button says why it is off.
    const needsAttention = shown?.phase === 'failed' && shown.changed
        && (status.host.state === 'blocked' || (seen.watched && !seen.sawBlocked));
    // A failure that changed nothing is news for the page that watched it. Another visit sees the
    // release card and nothing about a run that did no harm.
    const didNotStart = shown?.phase === 'failed' && !shown.changed && seen.watched;
    // The result of a finished upgrade is the page's answer to the progress card it was just showing,
    // so it appears only for a page that watched it run. The release card says the same afterwards,
    // with the installed version, and always shows, so Check now is never hidden behind an old result.
    const done = shown?.phase === 'done' && seen.watched;
    return {
        shown,
        progress: shown !== null && isActive(shown),
        needsAttention,
        didNotStart,
        done,
    };
}
