import { useMemo, useState } from 'react';

import { TAG_LIMIT } from '@/lib/annotations/notes';
import type { TagDto } from '@/lib/types';

/** The longest tag name the server accepts. */
export const TAG_MAX_LENGTH = 64;

export interface UseTagPickerArgs {
    /** Names currently applied, in the order the server returned them. */
    tags: readonly string[];
    /** The ledger's tag dictionary. */
    allTags: readonly TagDto[];
    onChange: (next: readonly string[]) => void;
    /**
     * The other side's tags. While `tags` is empty and these are not, picking
     * or unpicking a tag starts from them: the own set becomes the inherited
     * set with that one change, never the pick alone.
     */
    placeholderTags?: readonly string[];
    /**
     * The most tags the set may hold. The server refuses only a set that grows
     * past the limit, so a set already over it (a merge made it) may be kept or
     * trimmed: the caller passes the larger of the limit and the stored size.
     */
    maxCount?: number;
}

export interface TagPicker {
    filter: string;
    setFilter: (next: string) => void;
    /** This side shows the other side's tags, as its own are empty. */
    inheriting: boolean;
    /** The set being edited: the inherited one while inheriting, else `tags`. */
    effective: readonly string[];
    /** The dictionary, sorted by name. */
    pool: readonly TagDto[];
    /** The dictionary narrowed by the filter. */
    matches: readonly TagDto[];
    /** The filter, trimmed: the name a create would add. */
    createName: string;
    /** Whether a create row is offered for `createName`. */
    canCreate: boolean;
    /** The set is full: unchecked tags cannot be added. */
    atLimit: boolean;
    isApplied: (name: string) => boolean;
    /** The tag is not applied and the set has no room for it. */
    isBlocked: (name: string) => boolean;
    toggle: (name: string) => void;
    /** Adds `createName` when allowed, and clears the filter. */
    create: () => void;
}

/**
 * The state and rules of a tag picker, with no opinion on how it is drawn
 * (a popover on the desktop, a sheet on a phone).
 *
 * While this side inherits, the set the user is editing is the inherited one:
 * unpicking an inherited tag or adding to it starts from what the row shows,
 * so the first change keeps the rest of what was there.
 */
export function useTagPicker({
    tags,
    allTags,
    onChange,
    placeholderTags,
    maxCount = TAG_LIMIT,
}: UseTagPickerArgs): TagPicker {
    const [filter, setFilter] = useState('');

    const inheriting = tags.length === 0 && (placeholderTags?.length ?? 0) > 0;
    const effective = inheriting ? placeholderTags! : tags;

    const applied = useMemo(
        () => new Set(effective.map((t) => t.toLowerCase())),
        [effective],
    );

    // Just the dictionary. An applied tag is ALWAYS in it (txn_header_tags and
    // txn_leg_tags both carry a composite FK into tags(id, ledger_id)), so a
    // missing one means the fetch has not finished or something upstream is
    // broken, neither of which a picker should paper over: a synthesised row
    // would carry no colour, so a tag that has one would render without.
    const pool = useMemo(
        () => [...allTags].sort((a, b) =>
            a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })),
        [allTags],
    );

    const matches = useMemo(() => {
        const q = filter.trim().toLowerCase();
        return q.length === 0 ? pool : pool.filter((t) => t.name.toLowerCase().includes(q));
    }, [pool, filter]);

    // Offer creation only for a name that is not already in the dictionary,
    // case-insensitively, matching how the server resolves it.
    const createName = filter.trim();
    const atLimit = effective.length >= maxCount;
    const canCreate =
        createName.length > 0
        && createName.length <= TAG_MAX_LENGTH
        && !pool.some((t) => t.name.toLowerCase() === createName.toLowerCase())
        && !atLimit;

    const isApplied = (name: string) => applied.has(name.toLowerCase());

    const toggle = (name: string) => {
        const lower = name.toLowerCase();
        if (applied.has(lower)) {
            onChange(effective.filter((t) => t.toLowerCase() !== lower));
        } else if (!atLimit) {
            onChange([...effective, name]);
        }
    };

    const create = () => {
        if (!canCreate) return;
        onChange([...effective, createName]);
        setFilter('');
    };

    return {
        filter,
        setFilter,
        inheriting,
        effective,
        pool,
        matches,
        createName,
        canCreate,
        atLimit,
        isApplied,
        isBlocked: (name) => !isApplied(name) && atLimit,
        toggle,
        create,
    };
}
