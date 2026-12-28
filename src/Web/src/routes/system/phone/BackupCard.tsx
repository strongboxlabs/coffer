import { formatBytes } from '@/lib/format';
import type { BackupSummary } from '@/lib/types';

import { PhoneKebab } from '../../ledgers/home/phone/PhoneWidgetPanel';
import { formatBackupDateTime } from '../useBackups';

/**
 * One backup on a phone: its time, its size, the desktop's Pinned mark (and the label of a backup
 * held for an upgrade, ADR-0110, which is not a pin) and a 44px kebab that opens the card's actions
 * sheet. Pin or Unpin and Delete are in the sheet; Download is not offered (ADR-0135 D6), and the
 * sheet says so. A long label wraps to two lines and is cut there.
 */
export function BackupCard({ backup, onOpenActions }: { backup: BackupSummary; onOpenActions: () => void }) {
    const when = formatBackupDateTime(backup.createdAtUtc);
    return (
        <li className="flex min-h-fixed-64px items-center gap-2 rounded border border-border bg-surface py-1 pl-3 pr-1">
            <div className="min-w-0 flex-1">
                <p className="text-[0.9375rem] font-medium leading-[1.45]">
                    {when}
                    {backup.pinned ? (
                        <span className="ml-2 text-[0.8125rem] font-normal text-accent" title="Never deleted by retention">
                            📌 Pinned
                        </span>
                    ) : null}
                </p>
                {backup.upgradeLabel ? (
                    <p
                        className="line-clamp-2 break-words text-[0.8125rem] leading-[1.35] text-accent"
                        title="Kept until newer upgrade backups replace it"
                    >
                        {backup.upgradeLabel}
                    </p>
                ) : null}
                <p className="text-[0.8125rem] leading-[1.35] text-text-muted">{formatBytes(backup.sizeBytes)}</p>
            </div>
            <PhoneKebab label={`Actions for the backup from ${when}`} onOpen={onOpenActions} />
        </li>
    );
}
