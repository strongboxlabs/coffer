import { useEffect, useRef, type MutableRefObject, type ReactNode } from 'react';
import { X } from 'lucide-react';

/**
 * A list filter: its values as pills, each with its ✕, over the field that adds
 * one (a CheckList). Removing a pill takes away the button that held focus, so
 * focus goes on to the next pill's ✕, else the field (ADR-0023 §L).
 *
 * Shared by the report's Filter popover and the register's, so a list filter
 * reads and behaves the same in both.
 */
export function PillField({
    label, values, onRemove, field,
}: {
    label: string;
    values: readonly { key: string; name: string }[];
    onRemove: (key: string) => void;
    field: (fieldRef: MutableRefObject<HTMLInputElement | null>) => ReactNode;
}) {
    const fieldRef = useRef<HTMLInputElement | null>(null);
    const removeRefs = useRef(new Map<string, HTMLButtonElement>());
    const focusNext = useRef<string | null | undefined>(undefined);
    const keys = values.map((v) => v.key).join('\n');
    useEffect(() => {
        const target = focusNext.current;
        if (target === undefined) return;
        focusNext.current = undefined;
        const el = target === null ? null : removeRefs.current.get(target);
        (el ?? fieldRef.current)?.focus();
    }, [keys]);

    return (
        <div className="mb-2 flex min-w-0 flex-col gap-0.5">
            <span className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">
                {label}
            </span>
            {values.length > 0 ? (
                <ul className="mb-0.5 flex flex-wrap gap-1" aria-label={label}>
                    {values.map((v, i) => (
                        <li
                            key={v.key}
                            className="inline-flex items-center gap-1 rounded border border-border bg-surface-header py-px pr-1 pl-1.5 text-[0.6875rem] text-text"
                        >
                            {v.name}
                            <button
                                ref={(el) => {
                                    if (el) removeRefs.current.set(v.key, el);
                                    else removeRefs.current.delete(v.key);
                                }}
                                type="button"
                                aria-label={`Remove ${v.name}`}
                                onClick={() => {
                                    focusNext.current = values[i + 1]?.key ?? null;
                                    onRemove(v.key);
                                }}
                                className="rounded text-text-subtle hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                            >
                                <X aria-hidden className="size-icon-xs" />
                            </button>
                        </li>
                    ))}
                </ul>
            ) : null}
            {field(fieldRef)}
        </div>
    );
}
