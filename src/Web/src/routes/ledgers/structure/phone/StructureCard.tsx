import { useState, type ReactNode } from 'react';

import type { ContextMenuItem } from '@/components/ui/ContextMenu';
import { cn } from '@/lib/cn';

import { ActionsSheet } from '../../phone/ActionsSheet';

/**
 * One row of a Structure list on a phone: a card two lines tall, 64px at the least (ADR-0135 D5).
 *
 * Line one is the name (the one thing that is cut with an ellipsis, `min-w-0 truncate`), its
 * badges (Inactive, System) and, at the right, the row's figure, which never wraps and never
 * shrinks (`shrink-0 whitespace-nowrap`). Line two is the muted secondary text at 13px and, at
 * the right, the row's `pill` (the accounts' "N to review"). `indent` steps a tree row in, for the
 * Categories tab's sub-categories.
 *
 * A tap on the card opens the row (`onOpen`: an account's register, a category's, a tag's). The
 * 44px kebab opens an actions sheet of `menuItems`, the desktop row menu's own items in its order
 * and words, because a phone has no right-click and no hover (ADR-0021 Rule 10): a card never
 * attaches a context menu. A row with no `menuItems` (a system row, any row for a reader who
 * cannot edit) has no kebab at all, so it carries no control that could only be refused.
 *
 * The open target is a stretched button over the whole card, so a control the card holds (the
 * "no rate" figure) is a sibling above it and not a button inside a button. Whatever is passed
 * as `figure`, `badges` or `pill` that takes a tap of its own must wrap itself in `relative z-10`
 * to sit above the stretched target; plain text there lets the tap through to open the row.
 */
export function StructureCard({
    title,
    badges,
    figure,
    secondary,
    pill,
    indent = 0,
    inactive = false,
    onOpen,
    menuItems,
}: {
    /** The row's name, in plain text: it names the open target and the actions sheet. */
    title: string;
    /** Inactive and System, as `StructureBadge`s. */
    badges?: ReactNode;
    /** The row's figure, right of the name: an account's balance. */
    figure?: ReactNode;
    /** The line under the name. */
    secondary?: ReactNode;
    /** A mark at the right of the second line. */
    pill?: ReactNode;
    /** How many levels a tree row is stepped in. */
    indent?: number;
    /** An inactive row's name is muted and struck through, as the desktop's row link is. */
    inactive?: boolean;
    /** Opens the row. Absent: the card is plain text. */
    onOpen?: () => void;
    /** The kebab's items. Absent or empty: no kebab. */
    menuItems?: readonly ContextMenuItem[];
}) {
    const [acting, setActing] = useState(false);
    const hasMenu = menuItems !== undefined && menuItems.length > 0;
    return (
        <div
            className="relative flex min-h-fixed-64px items-center gap-1 rounded border border-border bg-surface pl-3"
            style={indent > 0 ? { marginLeft: `${indent * 0.75}rem` } : undefined}
        >
            <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5 py-2">
                <div className="flex min-w-0 items-center gap-2">
                    {onOpen !== undefined ? (
                        <button
                            type="button"
                            onClick={onOpen}
                            className={cn(
                                'min-w-0 truncate rounded text-left text-base font-medium',
                                inactive ? 'text-text-subtle line-through' : 'text-text',
                                // The whole card is the target: the button's box is stretched over it.
                                'after:absolute after:inset-0 after:content-[""]',
                                'focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-accent',
                            )}
                        >
                            {title}
                        </button>
                    ) : (
                        <span className={cn('min-w-0 truncate text-base font-medium', inactive ? 'text-text-subtle line-through' : 'text-text')}>{title}</span>
                    )}
                    {badges}
                    {figure !== undefined && figure !== null ? (
                        <span className="ml-auto shrink-0 whitespace-nowrap pl-2 text-[0.9375rem] tabular-nums text-text">
                            {figure}
                        </span>
                    ) : null}
                </div>
                {(secondary !== undefined && secondary !== null) || (pill !== undefined && pill !== null) ? (
                    <div className="flex min-w-0 items-center gap-2 text-[0.8125rem] text-text-muted">
                        <span className="min-w-0 flex-1 truncate">{secondary}</span>
                        {pill !== undefined && pill !== null ? (
                            <span className="shrink-0 whitespace-nowrap">{pill}</span>
                        ) : null}
                    </div>
                ) : null}
            </div>
            {hasMenu ? (
                <button
                    type="button"
                    aria-label={`Actions for ${title}`}
                    aria-haspopup="dialog"
                    onClick={() => setActing(true)}
                    className="relative z-10 inline-flex size-control-44px shrink-0 items-center justify-center rounded text-text-muted hover:bg-surface-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                    <svg width={14} height={14} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                        <circle cx="8" cy="3" r="1.4" />
                        <circle cx="8" cy="8" r="1.4" />
                        <circle cx="8" cy="13" r="1.4" />
                    </svg>
                </button>
            ) : (
                <span aria-hidden className="w-fixed-8px shrink-0" />
            )}
            {acting && hasMenu ? (
                <ActionsSheet title={title} items={menuItems} onClose={() => setActing(false)} />
            ) : null}
        </div>
    );
}
