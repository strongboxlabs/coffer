import { useNavigate } from '@tanstack/react-router';

import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { Panel, PanelBody } from '@/components/ui/Panel';
import { cn } from '@/lib/cn';
import { errorMessage } from '@/lib/errorMessage';
import type { UpgradeStatus } from '@/lib/types';

import { DesktopOnlyNote } from '../../ledgers/phone/DesktopOnlyNote';
import { useCheckForUpgrade } from '../useCheckForUpgrade';
import { useUpgradeAttempt } from '../useUpgradeAttempt';
import { useUpgradeStatus } from '../useUpgradeStatus';
import { isActive } from '../upgradeAttemptModel';
import {
    DidNotStartPhone,
    DoneCardPhone,
    NeedsAttentionPhone,
    ProgressCardPhone,
    ReleaseCardPhone,
} from './UpgradeCards';

/**
 * System, Upgrade on a phone (ADR-0135 D1, D6): what the desktop's page reads and shows, and none of
 * what it starts. The installed and the latest version, Check now, the release notes, the steps an
 * upgrade takes, and an attempt's progress and result, polled every 3 seconds exactly as the desktop's
 * page does so a person who started it on a computer can watch (one status query, `useUpgradeStatus`).
 * Starting an upgrade, its settings and the host's commands stay on the desktop layout: the page says
 * so at its foot, and in each card that would have printed a command.
 *
 * It draws the section's body only. The page around it (the title bar, the back chevron) is the System
 * page's.
 */
export function UpgradePhone() {
    const { query, status, accept } = useUpgradeStatus();
    return (
        <section aria-label="Upgrade" className="space-y-4">
            <p className={cn('text-text-muted', PHONE_FIELD_TEXT.note)}>
                Upgrade this install to the latest release. The new version runs on the host, so
                Coffer is unavailable for a few minutes while it swaps.
            </p>
            {query.isPending ? (
                <Panel><PanelBody><p className="text-base text-text-subtle">Loading…</p></PanelBody></Panel>
            ) : status === undefined ? (
                <Panel className="border-state-danger/40 bg-state-danger-soft">
                    <PanelBody>
                        <p role="alert" className="text-base text-state-danger">
                            {errorMessage(query.error, 'Could not load the upgrade status.')}
                        </p>
                    </PanelBody>
                </Panel>
            ) : (
                <UpgradeCards
                    status={status}
                    reconnecting={query.isError && isActive(status.attempt)}
                    lastAnswerAt={query.dataUpdatedAt}
                    onStatus={accept}
                />
            )}
            <DesktopOnlyNote sentence="Start an upgrade, and change its settings, on the desktop layout." />
        </section>
    );
}

function UpgradeCards({
    status, reconnecting, lastAnswerAt, onStatus,
}: {
    status: UpgradeStatus;
    reconnecting: boolean;
    lastAnswerAt: number;
    onStatus: (next: UpgradeStatus) => void;
}) {
    const navigate = useNavigate();
    // The section changes in place, as the desktop's tab does (`replace`), and the entry keeps the
    // state it had, so a page opened from the index still steps back to it.
    const openBackups = () => { void navigate({ to: '/system', search: { tab: 'backups' }, replace: true, state: true }); };
    const { shown, progress, needsAttention, didNotStart, done, dismiss } = useUpgradeAttempt(status);
    const { check, error } = useCheckForUpgrade(onStatus);

    if (shown !== null && progress) {
        return <ProgressCardPhone attempt={shown} reconnecting={reconnecting} lastAnswerAt={lastAnswerAt} />;
    }
    return (
        <>
            {needsAttention && shown !== null ? <NeedsAttentionPhone attempt={shown} onOpenBackups={openBackups} /> : null}
            {didNotStart && shown !== null ? <DidNotStartPhone attempt={shown} onDismiss={dismiss} /> : null}
            {done && shown !== null ? <DoneCardPhone attempt={shown} onOpenBackups={openBackups} /> : null}
            <ReleaseCardPhone
                status={status}
                onCheck={() => check.mutate()}
                checking={check.isPending}
                error={error}
            />
        </>
    );
}
