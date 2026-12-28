import { TAG_MAX_LENGTH, useTagPicker } from '@/components/tags/useTagPicker';
import { cn } from '@/lib/cn';
import type { TagDto } from '@/lib/types';

import { PhoneSheet } from '../PhoneSheet';
import { SheetSearch } from './SheetSearch';

/**
 * The tag editor as a sheet: a filter over the ledger's tags, then a 48px row for each with
 * a checkbox, its colour and its name. A tap applies or removes the tag at once, and the
 * sheet stays open for the next; Close (or Back) is the way out. A last row, under the list,
 * creates the typed name while that is allowed. The rules are the desktop popover's (`useTagPicker`): the set
 * starts from the other side's tags while this side inherits them, an unchecked tag cannot be
 * added once the set is full, and a name is created only when it is new and at most
 * `TAG_MAX_LENGTH` characters.
 */
export function TagsSheet({
    tags, allTags, placeholderTags, maxCount, onChange, onClose,
}: {
    tags: readonly string[];
    allTags: readonly TagDto[];
    placeholderTags: readonly string[] | undefined;
    maxCount: number;
    onChange: (next: readonly string[]) => void;
    onClose: () => void;
}) {
    const picker = useTagPicker({ tags, allTags, onChange, placeholderTags, maxCount });
    return (
        <PhoneSheet
            title="Tags"
            picker
            aboveKeypad
            onClose={onClose}
            toolbar={(
                <SheetSearch
                    label="Filter tags"
                    value={picker.filter}
                    onChange={picker.setFilter}
                    placeholder="Type to filter…"
                    maxLength={TAG_MAX_LENGTH}
                    focused
                />
            )}
        >
            {picker.matches.length === 0 ? (
                <p className="px-4 py-4 text-base text-text-subtle">
                    {picker.pool.length === 0 ? 'No tags in this ledger yet.' : 'No match.'}
                </p>
            ) : (
                <ul>
                    {picker.matches.map((t) => {
                        const on = picker.isApplied(t.name);
                        const blocked = picker.isBlocked(t.name);
                        return (
                            // The rule sits between rows; the last row has none under it, so the create
                            // row's own rule is the only line there.
                            <li key={t.id} className="border-b border-border last:border-b-0">
                                <label
                                    className={cn(
                                        'flex min-h-control-48px items-center gap-3 px-4 text-base',
                                        blocked ? 'text-text-subtle' : 'active:bg-surface-hover',
                                    )}
                                >
                                    <input
                                        type="checkbox"
                                        checked={on}
                                        onChange={() => picker.toggle(t.name)}
                                        // A full set takes no more tags; one already in it can still come out.
                                        disabled={blocked}
                                        className="size-swatch-sm flex-none"
                                    />
                                    {t.color === null ? null : (
                                        <span
                                            aria-hidden
                                            className="h-fixed-18px w-fixed-2px flex-none rounded-[1px]"
                                            style={{ backgroundColor: t.color }}
                                        />
                                    )}
                                    <span className="min-w-0 truncate" title={t.name}>{t.name}</span>
                                </label>
                            </li>
                        );
                    })}
                </ul>
            )}
            {picker.canCreate ? (
                // The last row of the list, under the last match; on a long list it stays at
                // the foot of the scroll region, so it is never scrolled out of reach.
                <button
                    type="button"
                    onClick={picker.create}
                    className="sticky bottom-0 flex h-control-48px w-full items-center gap-2 border-t border-border bg-surface px-4 text-left text-base text-accent"
                >
                    <span aria-hidden className="flex size-swatch-sm flex-none items-center justify-center text-xl font-bold">+</span>
                    <span className="min-w-0 truncate">Create “{picker.createName}”</span>
                </button>
            ) : null}
        </PhoneSheet>
    );
}
