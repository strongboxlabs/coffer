import { cn } from '@/lib/cn';

import { PhoneSheet } from '../../register/investment/phone/PhoneSheet';
import { SHEET_ROW } from '../../register/investment/phone/editor/SheetSearch';
import { PickedMark } from '../../register/shell/registerCues';

/** One option of a choice sheet. */
export interface PhoneChoiceOption {
    value: string;
    label: string;
    /** A line under the label that says what the option means (a date preset's day), 13px muted. */
    detail?: string;
    /** The option cannot be taken now: it is heard but does nothing, faded, with its `reason` under it. */
    disabled?: boolean;
    /** Why the option cannot be taken, printed under the row while it is `disabled`. */
    reason?: string;
}

/**
 * One choice from a short list, as a sheet (a widget setting that does not fit a segmented bar,
 * or whose options are the widget's accounts): a row per option, the picked one marked, a tap
 * picks it and closes the sheet. The phone's stand-in for the desktop's `<select>` and popover
 * pickers, which a phone does not draw (ADR-0134, "Questions answered while building": the
 * Overview's widget settings).
 *
 * An option may carry a `detail` line, and may be `disabled` with a `reason` (a report's compare
 * option that this period cannot take): a disabled option is `aria-disabled`, never the native
 * attribute, so a tap on it is heard and does nothing, as in the actions sheet. An option with
 * neither draws as it always did.
 */
export function PhoneChoiceSheet({ title, options, value, onPick, onClose }: {
    title: string;
    options: readonly PhoneChoiceOption[];
    /** The picked option's value. */
    value: string;
    onPick: (value: string) => void;
    onClose: () => void;
}) {
    return (
        <PhoneSheet title={title} picker onClose={onClose}>
            <ul>
                {options.map((o) => {
                    const picked = o.value === value;
                    const disabled = o.disabled === true;
                    const reason = disabled ? o.reason : undefined;
                    return (
                        <li key={o.value}>
                            <button
                                type="button"
                                aria-pressed={picked}
                                aria-disabled={disabled ? true : undefined}
                                onClick={() => {
                                    if (disabled) return;
                                    onPick(o.value);
                                }}
                                className={cn(
                                    SHEET_ROW,
                                    'border-b border-border',
                                    picked ? 'bg-accent-soft text-accent' : 'active:bg-surface-hover',
                                    disabled && 'opacity-50',
                                )}
                            >
                                {o.detail === undefined && reason === undefined ? (
                                    <span className="min-w-0 truncate">{o.label}</span>
                                ) : (
                                    <span className="min-w-0 flex-1">
                                        <span className="block truncate">{o.label}</span>
                                        {o.detail !== undefined ? (
                                            <span className="block text-[0.8125rem] text-text-muted">{o.detail}</span>
                                        ) : null}
                                        {reason !== undefined ? (
                                            <span className="block text-[0.8125rem] text-text-muted">{reason}</span>
                                        ) : null}
                                    </span>
                                )}
                                {picked ? <PickedMark /> : null}
                            </button>
                        </li>
                    );
                })}
            </ul>
        </PhoneSheet>
    );
}
