import { cn } from '@/lib/cn';
import type { LedgerInvestmentAction } from '@/lib/types';

import { ACTION_PICKER_ENTRIES } from '../../../../investment-edit/actionLayout';
import { PickedMark } from '../../../shell/registerCues';
import { PhoneSheet } from '../PhoneSheet';

/**
 * The Action picker as a sheet: the desktop's list, in its order, each action's word with
 * the hint the desktop shows as a tooltip printed under it. A tap picks and closes; the
 * picked action's row is marked. Picking the action already held changes nothing.
 */
export function ActionSheet({
    action, onPick, onClose,
}: {
    action: LedgerInvestmentAction | null;
    onPick: (next: LedgerInvestmentAction) => void;
    onClose: () => void;
}) {
    return (
        <PhoneSheet title="Action" onClose={onClose}>
            <ul>
                {ACTION_PICKER_ENTRIES.map(({ action: a, label, hint }) => {
                    const selected = a === action;
                    return (
                        <li key={a} className="border-b border-border">
                            <button
                                type="button"
                                aria-pressed={selected}
                                onClick={() => {
                                    if (!selected) onPick(a);
                                    onClose();
                                }}
                                className={cn(
                                    'flex min-h-fixed-52px w-full items-center justify-between gap-3 px-4 py-1.5 text-left',
                                    selected ? 'bg-accent-soft' : 'active:bg-surface-hover',
                                )}
                            >
                                <span className="min-w-0">
                                    <span className={cn('block text-base leading-5', selected && 'font-medium text-accent')}>
                                        {label}
                                    </span>
                                    <span className="block text-[0.8125rem] leading-[1.3] text-text-muted">{hint}</span>
                                </span>
                                {selected ? <PickedMark /> : null}
                            </button>
                        </li>
                    );
                })}
            </ul>
        </PhoneSheet>
    );
}
