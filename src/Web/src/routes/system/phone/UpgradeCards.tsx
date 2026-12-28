import { useState } from 'react';
import { ChevronRight } from 'lucide-react';

import { Button } from '@/components/ui/Button';
import { Panel, PanelBody } from '@/components/ui/Panel';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { formatLedgerDateTime } from '@/lib/dates';
import { cn } from '@/lib/cn';
import { formatRelative } from '@/lib/ledgerOperationDisplay';
import type { UpgradeAttempt, UpgradeStatus } from '@/lib/types';

import { CodeBlock } from '../../ledgers/phone/CodeBlock';
import { DesktopOnlyNote } from '../../ledgers/phone/DesktopOnlyNote';
import { KeyValueRow } from '../../ledgers/phone/KeyValueRow';
import { PhoneSheet } from '../../ledgers/register/investment/phone/PhoneSheet';
import { steps } from '../upgradeAttemptModel';
import { Pill, StepMark } from '../UpgradeParts';
import { HOST_COMMANDS_NOTE } from './upgradeNotes';

// The Upgrade page's cards on a phone (ADR-0135 D1, D6): the desktop's cards in the desktop's words,
// with every host command row replaced by one desk-only note, because the commands are for a shell on
// the host and the phone does not draw them. Nothing here starts an upgrade or changes its settings.

/** A link to a page outside the app, at a 44px target and the note's 13px. */
const OUTSIDE_LINK =
    'inline-flex min-h-control-44px items-center rounded text-[0.8125rem] font-medium text-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';

const NOTE = cn('text-text-muted', PHONE_FIELD_TEXT.note);

/** The installed version, and the one it moves to. The desktop's mono figures at the phone's size. */
function VersionLine({ from, to }: { from: string; to: string }) {
    return (
        <p className="font-mono">
            <span className="text-sm text-text-muted">{from}</span>
            <span className="px-2 text-text-subtle" aria-hidden="true">→</span>
            <span className="text-xl font-semibold">{to}</span>
        </p>
    );
}

/** The release: what is installed, what is the latest, Check now, and the notes behind a row. */
export function ReleaseCardPhone({
    status, onCheck, checking, error,
}: {
    status: UpgradeStatus;
    onCheck: () => void;
    checking: boolean;
    error: string | null;
}) {
    const [notesOpen, setNotesOpen] = useState(false);
    const latest = status.latest;
    return (
        <>
            <Panel>
                <PanelBody className="space-y-3">
                    <div className="space-y-1.5">
                        {status.updateAvailable && latest !== null ? (
                            <>
                                <Pill tone="accent">Update available</Pill>
                                <VersionLine from={status.installed} to={latest.version} />
                            </>
                        ) : (
                            <>
                                <Pill tone={latest === null ? 'neutral' : 'success'}>
                                    {latest === null ? 'Not checked yet' : 'Up to date'}
                                </Pill>
                                <p className="font-mono text-xl font-semibold">{status.installed}</p>
                            </>
                        )}
                        <p className={NOTE}>
                            {status.checkedAt
                                ? `Last checked ${formatRelative(status.checkedAt)}`
                                : 'Press Check now to look for a release.'}
                            {status.updateAvailable && latest?.publishedAt
                                ? ` · published ${formatLedgerDateTime(latest.publishedAt)}`
                                : ''}
                        </p>
                        {status.updateAvailable && latest !== null && latest.url.startsWith('https://github.com/') ? (
                            <a className={OUTSIDE_LINK} href={latest.url} target="_blank" rel="noopener noreferrer">
                                Release page on GitHub
                            </a>
                        ) : null}
                    </div>

                    <Button
                        type="button" variant="secondary" size="touch" className="w-full"
                        onClick={onCheck} pending={checking} pendingLabel="Checking…"
                    >
                        Check now
                    </Button>

                    {status.checkError ? (
                        <p role="alert" className={cn('text-state-danger', PHONE_FIELD_TEXT.note)}>
                            The last check failed: {status.checkError}
                        </p>
                    ) : null}
                    {error !== null ? (
                        <p role="alert" className={cn('text-state-danger', PHONE_FIELD_TEXT.note)}>{error}</p>
                    ) : null}

                </PanelBody>
                {status.updateAvailable && latest !== null && latest.notes.length > 0 ? (
                    <button
                        type="button"
                        onClick={() => setNotesOpen(true)}
                        className="flex min-h-control-44px w-full items-center justify-between border-t border-border px-4 text-left text-base text-text hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
                    >
                        <span>Release notes</span>
                        <ChevronRight className="size-icon-md flex-none text-text-subtle" aria-hidden />
                    </button>
                ) : null}
            </Panel>

            {status.updateAvailable && latest !== null ? (
                <Panel>
                    <PanelBody className="space-y-3">
                        <p className="text-base font-medium">What happens when you upgrade</p>
                        <ol className="list-decimal space-y-1.5 pl-5 text-base text-text-muted">
                            <li>
                                You confirm with your passkey. Coffer then takes a fresh backup and reads it back to check it.
                                The backup is labelled "before upgrade {status.installed} to {latest.version}".
                            </li>
                            <li>
                                The host swaps in the new version. Coffer is unavailable for a few minutes, longer if a
                                migration is large. This page reconnects by itself.
                            </li>
                            <li>
                                The result appears here. If the upgrade fails after it began changing this install, nothing is
                                rolled back for you. You restore the labelled backup, and you lose changes made after it.
                            </li>
                        </ol>
                        <p className={cn('text-text-subtle', PHONE_FIELD_TEXT.note)}>
                            A checked backup can be read back. That does not prove it restores.
                        </p>
                    </PanelBody>
                </Panel>
            ) : null}

            {notesOpen && latest !== null ? (
                <PhoneSheet title="Release notes" tall onClose={() => setNotesOpen(false)}>
                    <div className="p-4">
                        {/* Plain text, escaped by React: this page sits in front of a privileged action. */}
                        <CodeBlock label="Release notes" wrap>{latest.notes}</CodeBlock>
                    </div>
                </PhoneSheet>
            ) : null}
        </>
    );
}

/** An attempt under way: its steps, read off the phase the server reports, and the restart wait. */
export function ProgressCardPhone({
    attempt, reconnecting, lastAnswerAt,
}: { attempt: UpgradeAttempt; reconnecting: boolean; lastAnswerAt: number }) {
    return (
        <>
            <Panel>
                <PanelBody className="space-y-3">
                    <div className="space-y-1.5">
                        <Pill tone="warn">Upgrading</Pill>
                        <VersionLine from={attempt.from} to={attempt.to} />
                        <p className={NOTE}>Started {formatRelative(attempt.startedAtUtc)}</p>
                    </div>
                    <ul className="space-y-2.5" aria-label="Upgrade progress">
                        {steps(attempt.phase).map((step, i) => (
                            <li key={i} className={cn('flex items-start gap-2.5 text-base', step.state === 'pending' && 'text-text-subtle')}>
                                <StepMark state={step.state} />
                                <span>
                                    {step.lead !== undefined ? <><strong>{step.lead}</strong>{' '}</> : null}
                                    {step.text}
                                </span>
                            </li>
                        ))}
                    </ul>
                    <p className={NOTE}>
                        Leaving this page does not stop the upgrade. Coffer may be unavailable for several minutes.
                    </p>
                </PanelBody>
            </Panel>
            {reconnecting ? (
                <Panel className="border-state-warning/40 bg-state-warning-soft">
                    <PanelBody className="space-y-2">
                        <p role="status" className="text-base font-semibold text-state-warning">Waiting for Coffer to restart</p>
                        <p className={cn('text-text', PHONE_FIELD_TEXT.note)}>
                            No answer since {formatRelative(new Date(lastAnswerAt).toISOString())}. That is expected during a
                            restart. This page tries again every few seconds and shows the result when Coffer answers.
                        </p>
                        <DesktopOnlyNote sentence={HOST_COMMANDS_NOTE} />
                    </PanelBody>
                </Panel>
            ) : null}
        </>
    );
}

/** A failure after the install began to change: shown to everyone while the host refuses new upgrades. */
export function NeedsAttentionPhone({
    attempt, onOpenBackups,
}: { attempt: UpgradeAttempt; onOpenBackups: () => void }) {
    return (
        <Panel className="border-state-danger/40 bg-state-danger-soft">
            <PanelBody className="space-y-2">
                <div className="space-y-1.5">
                    <p role="alert" className="text-base font-semibold text-state-danger">Needs attention</p>
                    <Pill tone="danger">This install was changed</Pill>
                </div>
                <p className="text-base text-text">
                    The upgrade to {attempt.to} failed after it began changing this install. Nothing was retried or rolled back.
                </p>
                {attempt.message ? <p className={NOTE}>{attempt.message}</p> : null}
                <KeyValueRow label="Backup">before upgrade {attempt.from} to {attempt.to} (kept)</KeyValueRow>
                <DesktopOnlyNote sentence={HOST_COMMANDS_NOTE} />
                <p className={NOTE}>
                    Rollback is a restore of that backup on the release it came from. Changes made after the backup are lost.
                </p>
                <Button type="button" variant="secondary" size="touch" className="w-full" onClick={onOpenBackups}>
                    Open Backups
                </Button>
            </PanelBody>
        </Panel>
    );
}

/** A failure that changed nothing, for the page that watched it. */
export function DidNotStartPhone({
    attempt, onDismiss,
}: { attempt: UpgradeAttempt; onDismiss: () => void }) {
    return (
        <Panel className="border-state-warning/40 bg-state-warning-soft">
            <PanelBody className="space-y-2">
                <div className="space-y-1.5">
                    <p role="alert" className="text-base font-semibold text-state-warning">
                        The upgrade to {attempt.to} did not start
                    </p>
                    <Pill tone="warn">Nothing was changed</Pill>
                </div>
                {attempt.message ? <p className="text-base text-text">{attempt.message}</p> : null}
                <p className={NOTE}>The backup went back to normal retention.</p>
                <DesktopOnlyNote sentence={HOST_COMMANDS_NOTE} />
                <Button type="button" variant="secondary" size="touch" className="w-full" onClick={onDismiss}>Dismiss</Button>
            </PanelBody>
        </Panel>
    );
}

/** The result of a finished upgrade, for the page that watched it run. */
export function DoneCardPhone({
    attempt, onOpenBackups,
}: { attempt: UpgradeAttempt; onOpenBackups: () => void }) {
    // This page loaded before the upgrade, so it is still the old version of the app, and so is every
    // other Coffer tab left open across it. Reloading brings the new one in, so it is the first thing
    // offered; other tabs are not told, so the words name them.
    const stale = __APP_VERSION__ !== attempt.to;
    return (
        <Panel className="border-state-success/40 bg-state-success-soft">
            <PanelBody className="space-y-2">
                <div className="space-y-1">
                    <p role="status" className="text-base font-semibold text-state-success">
                        {attempt.message ?? `Coffer is now on ${attempt.to}.`}
                    </p>
                    <p className={NOTE}>{formatRelative(attempt.startedAtUtc)}</p>
                </div>
                <p className={NOTE}>
                    Upgraded from {attempt.from}. The backup taken for it is kept, and Coffer keeps the newest two upgrade backups.
                </p>
                {stale ? (
                    <p className={cn('text-text', PHONE_FIELD_TEXT.note)}>
                        Coffer is still the old version here, and so is each other Coffer tab or window left open. Reload Coffer in this one and in each of those to use {attempt.to}.
                    </p>
                ) : null}
                <div className="flex flex-col gap-2">
                    {stale ? (
                        <Button type="button" size="touch" className="w-full" onClick={() => window.location.reload()}>Reload</Button>
                    ) : null}
                    <Button type="button" variant="secondary" size="touch" className="w-full" onClick={onOpenBackups}>
                        Open Backups
                    </Button>
                </div>
            </PanelBody>
        </Panel>
    );
}
