import { useEffect, useId, useMemo, useRef, useState, type Ref } from 'react';

import { cn } from '@/lib/cn';
import type { TagDto } from '@/lib/types';

// Shared single-tag autocomplete (Tags v1). One text input plus a
// suggestion dropdown listing matching ledger tags (colour swatch + name
// + transaction count) and — when `allowCreate` and the draft doesn't match an
// existing tag — a "Create '<draft>'" row. Emits ONE chosen name via
// `onCommit`; the caller decides what to do with it (append to a chip
// list in the transaction editor, or set the single register filter).
// It owns no chips and no border, so it embeds either as the trailing
// field inside the editor's chip box or as a standalone filter field —
// styling comes in via `inputClassName`.

export interface TagComboboxProps {
    /** The ledger's tag dictionary (caller fetches — usually the shared
     *  React Query `['tags', ledgerId]`). */
    tags: readonly TagDto[];
    /** Fired when the user picks a suggestion or the Create row. The name
     *  is trimmed; for an existing tag it's that tag's stored casing. */
    onCommit: (name: string) => void;
    /** Fired on Backspace when the draft is empty — the editor's chip list
     *  uses it to remove the last applied tag (standard chip-input idiom). */
    onBackspaceEmpty?: () => void;
    /** Offer a "Create '<draft>'" row for a non-matching draft. Editor:
     *  true (create-on-first-use). Filter: false (filter existing only). */
    allowCreate?: boolean;
    /** Names to hide from suggestions (case-insensitive) — e.g. tags
     *  already applied to the transaction being edited. */
    excludeNames?: readonly string[];
    placeholder?: string;
    disabled?: boolean;
    autoFocus?: boolean;
    'aria-label'?: string;
    /** Classes for the <input> so it matches its host (borderless inside
     *  the editor chip box; a bordered field in the filter popover). */
    inputClassName?: string;
    /** Max chars accepted before commit (mirrors the server cap). */
    maxLength?: number;
    /** The <input>, for a host that moves focus to it. */
    inputRef?: Ref<HTMLInputElement>;
    /**
     * One choice that is not a tag, listed first while the draft is part of its
     * label: a report filter's "Untagged", postings with no tag in play. It is its
     * own row with its own callback, never a name, so a tag that happens to be
     * called the same is still that tag.
     */
    pinnedOption?: { label: string; onCommit: () => void } | null;
}

/** A row of the suggestions: the pinned choice, a tag, or the Create row. */
type Option = { kind: 'pinned' } | { kind: 'tag'; tag: TagDto } | { kind: 'create' };

export function TagCombobox({
    tags,
    onCommit,
    onBackspaceEmpty,
    allowCreate = true,
    excludeNames,
    placeholder,
    disabled,
    autoFocus,
    'aria-label': ariaLabel,
    inputClassName,
    maxLength = 64,
    inputRef,
    pinnedOption,
}: TagComboboxProps) {
    const listId = useId();
    const [draft, setDraft] = useState('');
    const [open, setOpen] = useState(false);
    const [highlight, setHighlight] = useState(0);

    const excludeLower = useMemo(
        () => new Set((excludeNames ?? []).map((n) => n.toLowerCase())),
        [excludeNames],
    );

    const trimmed = draft.trim();
    const draftLower = trimmed.toLowerCase();

    // Every match is listed: the dropdown scrolls (max-h + overflow-auto), so
    // a cap would only hide tags the user could not reach by scrolling.
    const matches = useMemo(
        () => tags.filter((t) => {
            const lower = t.name.toLowerCase();
            if (excludeLower.has(lower)) return false;
            return draftLower === '' || lower.includes(draftLower);
        }),
        [tags, excludeLower, draftLower],
    );

    // A Create row only when the draft is non-empty, creation is allowed,
    // and no existing tag matches it exactly (case-insensitive).
    const exactExists = useMemo(
        () => tags.some((t) => t.name.toLowerCase() === draftLower),
        [tags, draftLower],
    );
    const showCreate = allowCreate && trimmed.length > 0 && !exactExists;

    const showPinned = pinnedOption != null
        && (draftLower === '' || pinnedOption.label.toLowerCase().includes(draftLower));

    // Flat option list the keyboard + click share: the pinned choice, existing
    // matches, then the optional create row.
    const options: Option[] = useMemo(
        () => [
            ...(showPinned ? [{ kind: 'pinned' } as const] : []),
            ...matches.map((tag) => ({ kind: 'tag', tag }) as const),
            ...(showCreate ? [{ kind: 'create' } as const] : []),
        ],
        [matches, showCreate, showPinned],
    );

    // The suggestions are on screen only while open with something to show.
    const listShown = open && options.length > 0;

    // Arrow-key navigation keeps the highlighted row inside the scroll box.
    const listRef = useRef<HTMLUListElement>(null);
    useEffect(() => {
        if (!listShown) return;
        const row = listRef.current?.children[highlight];
        if (row instanceof HTMLElement && typeof row.scrollIntoView === 'function') {
            row.scrollIntoView({ block: 'nearest' });
        }
    }, [highlight, listShown]);

    const commit = (name: string) => {
        const value = name.trim();
        if (value.length === 0 || value.length > maxLength) return;
        onCommit(value);
        setDraft('');
        setOpen(false);
        setHighlight(0);
    };

    const commitOption = (index: number) => {
        const opt = options[index];
        if (opt === undefined) return;
        if (opt.kind === 'pinned') {
            pinnedOption?.onCommit();
            setDraft('');
            setOpen(false);
            setHighlight(0);
            return;
        }
        commit(opt.kind === 'create' ? trimmed : opt.tag.name);
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (!open) setOpen(true);
            setHighlight((h) => Math.min(h + 1, Math.max(options.length - 1, 0)));
            return;
        }
        if (e.key === 'ArrowUp') {
            e.preventDefault();
            setHighlight((h) => Math.max(h - 1, 0));
            return;
        }
        if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault();
            if (open && options.length > 0) {
                commitOption(Math.min(highlight, options.length - 1));
            } else if (allowCreate) {
                commit(trimmed);
            }
            return;
        }
        if (e.key === 'Escape') {
            // With the suggestions showing, this Escape closes them and nothing
            // else, the rule every list follows (ADR-0023 §F): marked handled
            // and stopped, so nothing further out acts on it. With none
            // showing it is not this control's, and goes on unmarked.
            if (listShown) {
                e.preventDefault();
                e.stopPropagation();
            }
            setOpen(false);
            return;
        }
        if (e.key === 'Backspace' && draft.length === 0) {
            onBackspaceEmpty?.();
        }
    };

    return (
        <div className="relative min-w-0 flex-1">
            <input
                ref={inputRef}
                type="text"
                role="combobox"
                aria-expanded={open}
                aria-controls={listId}
                aria-autocomplete="list"
                aria-label={ariaLabel}
                value={draft}
                disabled={disabled}
                autoFocus={autoFocus}
                maxLength={maxLength}
                placeholder={placeholder}
                onChange={(e) => {
                    setDraft(e.target.value);
                    setOpen(true);
                    setHighlight(0);
                }}
                onFocus={() => setOpen(true)}
                onBlur={() => setOpen(false)}
                onKeyDown={handleKeyDown}
                className={inputClassName}
            />
            {listShown ? (
                <ul
                    ref={listRef}
                    id={listId}
                    role="listbox"
                    className="absolute left-0 top-full z-40 mt-1 max-h-fixed-224px w-fixed-224px max-w-[16rem] overflow-auto rounded border border-border bg-surface py-1 text-xs shadow-lg"
                >
                    {options.map((opt, i) => {
                        const key = opt.kind === 'tag' ? opt.tag.id : `__${opt.kind}__`;
                        return (
                            <li key={key} role="option" aria-selected={i === highlight}>
                                <button
                                    type="button"
                                    // Keep focus on the input so the blur-close
                                    // doesn't fire before the click commits.
                                    onMouseDown={(e) => e.preventDefault()}
                                    onMouseEnter={() => setHighlight(i)}
                                    onClick={() => commitOption(i)}
                                    className={cn(
                                        'flex w-full items-center gap-2 px-2 py-1 text-left',
                                        i === highlight ? 'bg-surface-hover' : 'hover:bg-surface-hover',
                                    )}
                                >
                                    {opt.kind === 'create' ? (
                                        <span className="truncate text-accent">
                                            Create “{trimmed}”
                                        </span>
                                    ) : opt.kind === 'pinned' ? (
                                        <span className="min-w-0 flex-1 truncate italic text-text-muted">
                                            {pinnedOption?.label}
                                        </span>
                                    ) : (
                                        <>
                                            <span
                                                aria-hidden
                                                className={cn(
                                                    'size-dot-md shrink-0 rounded-full border border-border/50',
                                                    opt.tag.color ? '' : 'bg-surface-hover',
                                                )}
                                                style={opt.tag.color ? { backgroundColor: opt.tag.color } : undefined}
                                            />
                                            <span className="min-w-0 flex-1 truncate text-text">
                                                {opt.tag.name}
                                            </span>
                                            <span className="shrink-0 tabular-nums text-text-subtle">
                                                {opt.tag.transactionCount}
                                            </span>
                                        </>
                                    )}
                                </button>
                            </li>
                        );
                    })}
                </ul>
            ) : null}
        </div>
    );
}
