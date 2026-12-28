import { Checkbox } from '@/components/ui/Checkbox';
import { PendingLabel } from '@/components/ui/PendingLabel';
import { usePendingButtonProps } from '@/components/ui/pending';

import { PhoneSheet } from '../../investment/phone/PhoneSheet';
import type { MoreEntry } from '../../investment/phone/MoreSheets';

/** An entry's icon: its own, or while its request is in flight the one that says so. */
function EntryIcon({ entry }: { entry: MoreEntry }) {
    const running = entry.pending === true && entry.runningIcon !== undefined;
    return <span className="flex-none text-text-muted">{running ? entry.runningIcon : entry.icon}</span>;
}

/**
 * The bank register's More sheet: what the investment register's offers (`MoreSheet`: the
 * title bar's menu as 52px rows, an entry that sends a request held while it is in flight,
 * a refusal kept in the sheet it was pressed in), and, on a category's register that has
 * sub-categories, the desktop's `Include sub-categories` switch as a checkbox row with the
 * desktop's tooltip as its hint (the control row has no room for it). The switch is owned by
 * the URL, so the sheet stays open when it is ticked.
 *
 * `title` is the account's name; on a category it is the whole trail, ledger to leaf.
 */
export function BankMoreSheet({
    title,
    entries,
    subcategories,
    error = null,
    onClose,
}: {
    title: string;
    entries: readonly MoreEntry[];
    /** The Include sub-categories switch; absent where the register has none. */
    subcategories?: { included: boolean; onChange: (included: boolean) => void };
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
                {subcategories !== undefined ? (
                    <li>
                        <Checkbox
                            label={(
                                <span className="block">
                                    <span className="block">Include sub-categories</span>
                                    <span className="block text-[0.8125rem] text-text-muted">
                                        Show entries filed under this category&apos;s descendants as well as its own
                                    </span>
                                </span>
                            )}
                            boxSize="lg"
                            className="flex-none"
                            wrapperClassName="min-h-fixed-52px gap-3 border-b border-border/50 px-4 py-1.5 text-base"
                            checked={subcategories.included}
                            onChange={(e) => subcategories.onChange(e.target.checked)}
                        />
                    </li>
                ) : null}
            </ul>
            {error !== null ? (
                <p role="alert" className="px-4 py-3 text-sm text-state-danger">{error}</p>
            ) : null}
        </PhoneSheet>
    );
}
