import { useState, type ReactNode } from 'react';

import type { ContextMenuItem } from '@/components/ui/ContextMenu';
import { cn } from '@/lib/cn';

import { ActionsSheet } from '../../phone/ActionsSheet';

/**
 * One category of the Categories list on a phone (ADR-0135 D5): `StructureCard`'s two lines, drawn
 * for a tree. The card names the category by its LEAF (indentation says where it sits), while its
 * kebab, the actions sheet's title and the open target's hover title carry the full
 * `Parent/Child` path: two same-named leaves under different parents are told apart there, as the
 * desktop's row does with its hover title and its aria label.
 *
 * `StructureCard` takes one `title` for the card, the kebab's label and the sheet's title, so it
 * cannot name a leaf on the card and a path on the sheet; this is its layout with the two apart.
 * It keeps its sizes (64px at the least, a 44px kebab), its stretched open target and its rule that
 * a control the card holds sits above that target (`relative z-10`), and attaches no context menu.
 * Without `menuItems` (a system category, any category for a reader who cannot edit) it has no
 * kebab at all.
 */
export function CategoryCard({
    name,
    path,
    badges,
    figure,
    secondary,
    indent = 0,
    inactive = false,
    onOpen,
    menuItems,
}: {
    /** The leaf name, drawn on the card. */
    name: string;
    /** The full path: the kebab's label, the open target's hover title and the sheet's title. */
    path: string;
    /** Inactive and System, as `StructureBadge`s. */
    badges?: ReactNode;
    /** The category's total, right of the name. A control in it wraps itself in `relative z-10`. */
    figure?: ReactNode;
    /** The line under the name. */
    secondary?: ReactNode;
    /** How many levels the category is stepped in: 12px each, with no cap. */
    indent?: number;
    inactive?: boolean;
    onOpen: () => void;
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
                    <button
                        type="button"
                        onClick={onOpen}
                        title={`Open the ${path} register`}
                        className={cn(
                            'min-w-0 truncate rounded text-left text-base font-medium',
                            inactive ? 'text-text-subtle line-through' : 'text-text',
                            // The whole card is the target: the button's box is stretched over it.
                            'after:absolute after:inset-0 after:content-[""]',
                            'focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-accent',
                        )}
                    >
                        {name}
                    </button>
                    {badges}
                    {figure !== undefined && figure !== null ? (
                        <span className="ml-auto shrink-0 whitespace-nowrap pl-2 text-[0.9375rem] tabular-nums text-text">
                            {figure}
                        </span>
                    ) : null}
                </div>
                {secondary !== undefined && secondary !== null ? (
                    <div className="min-w-0 truncate text-[0.8125rem] text-text-muted">{secondary}</div>
                ) : null}
            </div>
            {hasMenu ? (
                <button
                    type="button"
                    aria-label={`Actions for ${path}`}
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
                <ActionsSheet title={path} items={menuItems} onClose={() => setActing(false)} />
            ) : null}
        </div>
    );
}
