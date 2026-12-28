import { useId, useState, type ReactNode } from 'react';

import { ActionFooter } from '@/components/ui/ActionFooter';
import { FIELD_LABEL_CLASS, PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { PendingLabel } from '@/components/ui/PendingLabel';
import { usePendingButtonProps } from '@/components/ui/pending';
import { cn } from '@/lib/cn';
import type { IndexBucketDto } from '@/lib/types/register';

import { resolveJumpTarget } from '../../bucketSeek';
import { PhoneSheet } from './PhoneSheet';

export interface MoreEntry {
    id: string;
    label: string;
    icon: ReactNode;
    /** The icon while the entry's request is in flight, where the desktop's button turns its own
     *  (the sync arrows spin). Without it the icon stays as it is. */
    runningIcon?: ReactNode;
    /** A line under the label: the desktop button's title, which a phone has no hover for. */
    hint?: string;
    onSelect: () => void;
    /**
     * An entry that sends a request is held while it is in flight (`pending`, false at rest)
     * and reads `pendingLabel`; the sheet stays open until the request settles, and the page
     * closes it. An entry without `pending` closes the sheet and runs.
     */
    pending?: boolean;
    pendingLabel?: string;
}

/** An entry's icon: its own, or while its request is in flight the one that says so. */
function EntryIcon({ entry }: { entry: MoreEntry }) {
    const running = entry.pending === true && entry.runningIcon !== undefined;
    return <span className="flex-none text-text-muted">{running ? entry.runningIcon : entry.icon}</span>;
}

/**
 * The More sheet, titled with the account: what the title bar's menu offers, as 52px
 * rows. The page offers More only while it has an entry, so this never opens empty.
 * `error` is a refusal an entry's request came back with, kept in the sheet it was
 * pressed in.
 */
export function MoreSheet({
    title,
    entries,
    error = null,
    onClose,
}: {
    title: string;
    entries: readonly MoreEntry[];
    error?: string | null;
    onClose: () => void;
}) {
    const pendingProps = usePendingButtonProps();
    return (
        <PhoneSheet title={title} onClose={onClose}>
            <ul>
                {entries.map((entry) => (
                    <li key={entry.id}>
                        <button
                            type="button"
                            {...pendingProps(entry.pending, () => {
                                if (entry.pending === undefined) onClose();
                                entry.onSelect();
                            })}
                            className="flex min-h-fixed-52px w-full items-center gap-3 border-b border-border/50 px-4 py-1.5 text-left text-base text-text aria-disabled:opacity-50"
                        >
                            <EntryIcon entry={entry} />
                            <span className="min-w-0 flex-1">
                                <span className="block">
                                    {entry.pendingLabel !== undefined ? (
                                        <PendingLabel
                                            pending={entry.pending === true}
                                            label={entry.label}
                                            pendingLabel={entry.pendingLabel}
                                        />
                                    ) : entry.label}
                                </span>
                                {entry.hint !== undefined ? (
                                    <span className="block text-[0.8125rem] text-text-muted">{entry.hint}</span>
                                ) : null}
                            </span>
                        </button>
                    </li>
                ))}
            </ul>
            {error !== null ? (
                <p role="alert" className="px-4 py-3 text-sm text-state-danger">{error}</p>
            ) : null}
        </PhoneSheet>
    );
}

/**
 * Jump to date as a sheet: the desktop popover's own question and refusals. A date picked
 * resolves to its month, or the nearest month with activity (`resolveJumpTarget`); the
 * register then seeks there. A date with nothing near it says so and stays open.
 */
export function JumpSheet({
    buckets,
    onSeek,
    onClose,
}: {
    buckets: readonly IndexBucketDto[];
    onSeek: (sampleHeaderId: string) => void;
    onClose: () => void;
}) {
    const [value, setValue] = useState('');
    const [error, setError] = useState<string | null>(null);
    const fieldId = useId();
    const errorId = useId();

    const jump = () => {
        const resolved = resolveJumpTarget(value, buckets);
        if (!resolved.ok) {
            setError(resolved.message);
            return;
        }
        onSeek(resolved.bucket.sampleHeaderId);
        onClose();
    };

    return (
        <PhoneSheet
            title="Jump to date"
            onClose={onClose}
            footer={(
                <ActionFooter
                    layout="stacked"
                    cancel={{ label: 'Cancel', onClick: onClose }}
                    confirm={{ label: 'Jump', onClick: jump }}
                />
            )}
        >
            <div className="flex flex-col gap-1 px-4 py-4">
                <label htmlFor={fieldId} className={cn(FIELD_LABEL_CLASS, PHONE_FIELD_TEXT.label)}>
                    Date
                </label>
                <input
                    id={fieldId}
                    type="date"
                    value={value}
                    onChange={(e) => {
                        setValue(e.target.value);
                        setError(null);
                    }}
                    aria-invalid={error !== null ? true : undefined}
                    aria-describedby={error !== null ? errorId : undefined}
                    className="h-control-44px w-full rounded border border-border bg-surface px-3 text-base text-text"
                />
                {error !== null ? (
                    <p id={errorId} role="alert" className="text-sm text-state-danger">{error}</p>
                ) : null}
            </div>
        </PhoneSheet>
    );
}
