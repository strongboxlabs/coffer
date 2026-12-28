import { useEffect, useRef, type MutableRefObject, type ReactNode } from 'react';
import { X } from 'lucide-react';

import { cn } from '@/lib/cn';

/**
 * One value of a list filter: its name and the ✕ that takes it off. The register's popover
 * draws it at text size; `touch` is the phone's, a taller pill with a 44px ✕ to press, the
 * same colours and the same mark.
 */
export function FilterPill({
    name, onRemove, removeRef, touch = false,
}: {
    name: string;
    onRemove: () => void;
    removeRef?: (el: HTMLButtonElement | null) => void;
    touch?: boolean;
}) {
    return (
        <li
            className={cn(
                'inline-flex items-center rounded border border-border bg-surface-header text-text',
                touch
                    ? 'h-control-40px max-w-full pl-2.5 text-sm'
                    : 'gap-1 py-px pr-1 pl-1.5 text-[0.6875rem]',
            )}
        >
            {touch ? <span className="min-w-0 truncate">{name}</span> : name}
            <button
                ref={removeRef}
                type="button"
                aria-label={`Remove ${name}`}
                onClick={onRemove}
                className={cn(
                    'rounded text-text-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                    touch
                        ? 'flex size-control-44px flex-none items-center justify-center'
                        : 'hover:text-text',
                )}
            >
                <X aria-hidden className={touch ? 'size-icon-lg' : 'size-icon-xs'} />
            </button>
        </li>
    );
}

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
                        <FilterPill
                            key={v.key}
                            name={v.name}
                            removeRef={(el) => {
                                if (el) removeRefs.current.set(v.key, el);
                                else removeRefs.current.delete(v.key);
                            }}
                            onRemove={() => {
                                focusNext.current = values[i + 1]?.key ?? null;
                                onRemove(v.key);
                            }}
                        />
                    ))}
                </ul>
            ) : null}
            {field(fieldRef)}
        </div>
    );
}
