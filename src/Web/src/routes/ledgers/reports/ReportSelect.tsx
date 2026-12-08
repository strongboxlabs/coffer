import { FieldLabel } from '@/components/ui/FieldLabel';

/** A labelled native select, the report bars' one dropdown. */
export function Select({
    label, value, options, onChange, labels, unavailable, disabledHint,
}: {
    label: string;
    value: string;
    options: readonly string[];
    onChange: (value: string) => void;
    /** Display text per value, where the UI's word differs from the API's. */
    labels?: Readonly<Record<string, string>>;
    /**
     * Options that do not apply to the report as it is set, each with the hint
     * that says why. One still shows while it is the value, so the control never
     * reads as something the report is not.
     */
    unavailable?: Readonly<Record<string, string>>;
    /**
     * The whole control does not apply, with the hint that says why. It keeps its
     * value on screen, as a disabled field does.
     */
    disabledHint?: string;
}) {
    const id = `report-${label.replace(/\s+/g, '-').toLowerCase()}`;
    // The hints are on the control too: a disabled option's own tooltip is not
    // shown by every browser, the closed control's is.
    const optionHints = options.filter((o) => o !== value && unavailable?.[o] !== undefined)
        .map((o) => unavailable![o]!);
    const title = disabledHint ?? (optionHints.length > 0 ? optionHints.join(' · ') : undefined);
    return (
        <div className="flex min-w-0 flex-col gap-1">
            <FieldLabel htmlFor={id}>{label}</FieldLabel>
            <select
                id={id}
                value={value}
                onChange={(e) => onChange(e.target.value)}
                disabled={disabledHint !== undefined}
                title={title}
                className="h-control-28px rounded border border-border bg-surface px-2 text-xs text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-60"
            >
                {options.map((o) => {
                    const hint = o === value ? undefined : unavailable?.[o];
                    return (
                        <option key={o} value={o} disabled={hint !== undefined} title={hint}>
                            {labels?.[o] ?? o}
                        </option>
                    );
                })}
            </select>
        </div>
    );
}
