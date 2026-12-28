import {
    useCallback,
    useEffect,
    useId,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    type CSSProperties,
    type KeyboardEvent,
    type ReactNode,
} from 'react';

import { cn } from '@/lib/cn';

import { happenedInside } from './popoverDismissal';
import { successorOf } from './rowRemovalFocus';

// ContextMenu — anchored popover triggered by right-click (or
// programmatically), used today for per-row register actions
// (Delete / Duplicate / Show Other Side).
//
// Contract (this file's reason-for-being):
//
//   * Opens at the supplied screen-coordinates; flips to fit when the
//     menu would otherwise spill off the right or bottom edge.
//   * Items are a flat array; rendering / icons / shortcut hints all
//     come from the per-item shape (`label`, `onSelect`, `danger`,
//     `disabled`, `shortcutHint`).
//   * Keyboard:
//       ArrowDown / ArrowUp — move highlight (wraps).
//       Enter / Space      — activate highlighted item.
//       Esc                — close and give focus back to where it was
//                            when the menu opened (does not bubble —
//                            parent form's cancel handler must not also
//                            fire).
//       Tab                — close + move focus naturally to the next
//                            element (modern web convention: Tab
//                            commits the menu's selection out is fine).
//   * Outside click / blur / window blur — close.
//   * Items with `disabled: true` are skipped by ArrowUp/ArrowDown
//     and are non-clickable.
//   * Focus: the menu takes it on open and gives it back on close, to
//     whatever had it (the row's kebab), so a keyboard user is where they
//     were after Esc, after a choice, and after the dialog a choice opened
//     is closed. The highlighted item is exposed through
//     `aria-activedescendant`, since the menu, not the item, holds focus.
//
// Why not a third-party library: we already hand-rolled Typeahead in
// the same idiom and we want zero new runtime deps in PR-4.7. Radix-
// DropdownMenu would be the obvious upgrade if/when we add more menu
// surfaces — file an ADR if you reach for it.

export interface ContextMenuItem {
    /** Stable identity for keyboard nav + React reconciliation. */
    id: string;
    /** Visible row label. */
    label: string;
    /** Activation callback. The component closes the menu before
     * calling this — `onSelect` is free to navigate / open dialogs
     * without racing against the menu's close. */
    onSelect: () => void;
    /** Render in a destructive style (text-state-danger). The menu
     * doesn't gate the action — confirm dialogs are the caller's
     * responsibility. */
    danger?: boolean;
    /** Skip in arrow-key navigation; render at reduced opacity. */
    disabled?: boolean;
    /** Hover text. A disabled item uses it to say why it is. */
    title?: string;
    /** Optional right-aligned shortcut hint ("⌘D", "Del", …). Pure
     * presentation — the menu does not bind these keys itself. */
    shortcutHint?: string;
}

/** Coordinates where the menu's top-left corner should anchor.
 *  Screen-relative (i.e. `clientX` / `clientY` from a mouse event). */
export interface ContextMenuAnchor {
    x: number;
    y: number;
}

export interface ContextMenuProps {
    /** Menu anchor. The component reads this once on mount; remount
     * (via React `key`) to reposition. */
    anchor: ContextMenuAnchor;
    /** Item list. Empty arrays still render an empty rounded surface
     * — render-guard at the caller if "no items" should hide it. */
    items: readonly ContextMenuItem[];
    /** Fired on Esc / outside-click / Tab / successful item activation.
     * The component itself closes (re-renders nothing) only via
     * unmount, so the caller's state drives visibility. */
    onClose: () => void;
    /** The menu's accessible name, e.g. `Actions for Groceries`. A menu with none is announced as
     *  an unnamed menu. */
    label?: string;
}

export function ContextMenu({ anchor, items, onClose, label }: ContextMenuProps) {
    const rootRef = useRef<HTMLDivElement | null>(null);
    // Where focus was before the menu took it: the kebab that opened it, or
    // whatever held focus when a right-click did. An Escape hands it back, and
    // so does the menu going, when nothing else has claimed focus.
    const returnFocusRef = useRef<HTMLElement | null>(null);
    const baseId = useId();
    const itemId = (item: ContextMenuItem) => `${baseId}-${item.id}`;

    const activeIndices = useMemo(
        () => items.map((item, idx) => (item.disabled ? -1 : idx)).filter(i => i >= 0),
        [items],
    );

    const initialIndex = activeIndices.length > 0 ? activeIndices[0] : -1;
    const [highlightedIndex, setHighlightedIndex] = useState<number>(initialIndex);
    // The highlight starts on the first enabled item. An item that is enabled only after the
    // menu opened (one waiting on a read) moves it there, until the reader has moved it
    // themselves, so Enter on a freshly opened menu does what it did before the item waited.
    const highlightMoved = useRef(false);
    useEffect(() => {
        if (highlightMoved.current) return;
        setHighlightedIndex(activeIndices.length > 0 ? activeIndices[0]! : -1);
    }, [activeIndices]);

    // After mount, position + focus.
    //
    // NOT `visibility: hidden` while it measures: a browser will not focus an element that is not
    // visible, so the focus() below was a silent no-op, the opener kept focus, and no key reached
    // the menu. jsdom does not model that, so the tests passed over it. The measure-and-move
    // below is a layout effect, flushed before the browser paints, so the menu is never seen
    // at the unmeasured spot.
    const [position, setPosition] = useState<CSSProperties>({
        left: anchor.x,
        top: anchor.y,
    });
    useLayoutEffect(() => {
        const node = rootRef.current;
        if (!node) return;
        const rect = node.getBoundingClientRect();
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const margin = 4;
        // Flip horizontally if menu would spill off the right.
        const left = anchor.x + rect.width + margin > vw
            ? Math.max(margin, anchor.x - rect.width)
            : anchor.x;
        // Flip vertically if menu would spill off the bottom.
        const top = anchor.y + rect.height + margin > vh
            ? Math.max(margin, anchor.y - rect.height)
            : anchor.y;
        setPosition({ left, top });
        // Whatever had focus when the menu opened (the kebab, or nothing). Taken before the
        // menu takes it, and given back when the menu goes, wherever the menu was closed from.
        // Never read from inside the menu: a re-run on a moved anchor can find the menu itself
        // focused, and that is not where focus goes back to.
        const before = document.activeElement;
        if (before instanceof HTMLElement && !node.contains(before)) returnFocusRef.current = before;
        const opener = returnFocusRef.current;
        // preventScroll: the menu is fixed at the pointer, and focusing it must not move the page.
        node.focus({ preventScroll: true });
        return () => {
            // Only when the menu still holds it, or nothing does. If a choice's own handler moved
            // focus somewhere on purpose before the menu went, that is where it stays. (A click on
            // another field does not reach this: the menu closes on the pointer going down, before
            // the browser moves focus, so the click lands after the restore and wins.)
            const holder = document.activeElement;
            const unclaimed = holder === null || holder === document.body || node.contains(holder);
            if (opener === null || !unclaimed) return;
            // A choice that took the opener's row away: the same control on the next
            // row, the previous one, or the list's add control takes focus
            // (rowRemovalFocus.ts). Asked first, because a menu drawn inside the row
            // it removes goes before the row leaves the page: the list has already
            // taken the opener away, though it is still on the page.
            const successor = successorOf(opener);
            // preventScroll: a scroll closes the menu, and bringing the opener back into view
            // would undo the scroll that closed it.
            if (successor !== null) successor.focus({ preventScroll: true });
            else if (opener.isConnected) opener.focus({ preventScroll: true });
        };
    }, [anchor.x, anchor.y]);

    // Outside-click + window-blur dismissal.
    useEffect(() => {
        function handlePointerDown(e: MouseEvent) {
            if (rootRef.current && !happenedInside(e, rootRef.current)) {
                onClose();
            }
        }
        function handleWindowBlur() {
            onClose();
        }
        // Listen on pointerdown (not click) so the menu closes before
        // any other handler runs on the click that opens another menu.
        window.addEventListener('pointerdown', handlePointerDown);
        window.addEventListener('blur', handleWindowBlur);
        // A scroll strands the menu. Its coordinates are captured once, at
        // open, and it is position:fixed — so it does not move with the row
        // that spawned it, and after a scroll it floats over an unrelated one,
        // still offering that row's actions. Closing is the only honest
        // response: a menu cannot follow an anchor it never measured.
        //
        // CAPTURE PHASE, and on document rather than window, because scroll
        // events do NOT bubble and the document itself never scrolls here —
        // the app shell is `h-dvh overflow-hidden`, so every scrollport that
        // can move a row is an inner element (the register's scroll surface,
        // the splits grid's leg viewport, a dialog body). A bubble-phase
        // window listener would fire for none of them.
        document.addEventListener('scroll', onClose, true);
        return () => {
            window.removeEventListener('pointerdown', handlePointerDown);
            window.removeEventListener('blur', handleWindowBlur);
            document.removeEventListener('scroll', onClose, true);
        };
    }, [onClose]);

    const moveHighlight = useCallback(
        (delta: 1 | -1) => {
            if (activeIndices.length === 0) return;
            const currentPos = activeIndices.indexOf(highlightedIndex);
            const nextPos = currentPos === -1
                ? (delta === 1 ? 0 : activeIndices.length - 1)
                : (currentPos + delta + activeIndices.length) % activeIndices.length;
            highlightMoved.current = true;
            setHighlightedIndex(activeIndices[nextPos]);
        },
        [activeIndices, highlightedIndex],
    );

    const activate = useCallback(
        (index: number) => {
            const item = items[index];
            if (!item || item.disabled) return;
            onClose();
            item.onSelect();
        },
        [items, onClose],
    );

    const handleKeyDown = useCallback(
        (e: KeyboardEvent<HTMLDivElement>) => {
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                moveHighlight(1);
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                moveHighlight(-1);
            } else if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                if (highlightedIndex >= 0) activate(highlightedIndex);
            } else if (e.key === 'Escape') {
                // An Escape something nearer already used (marked handled)
                // is not the menu's to act on.
                if (e.defaultPrevented) return;
                // Marked handled and stopped, as a list's is (ADR-0023 §F):
                // the editor or register row around the opener must not also
                // cancel anything as a side effect of closing me.
                e.preventDefault();
                e.stopPropagation();
                onClose();
                // Focus goes back to where the menu was opened from, in this
                // keystroke, not only once the caller's state has removed the
                // menu: in an editor the next Escape, the one that should
                // cancel the edit, must start from the opener, and a caller
                // that keeps the menu mounted must not leave focus on it.
                // (The unmount then finds focus claimed and leaves it.)
                const back = returnFocusRef.current;
                if (back !== null && back.isConnected) back.focus({ preventScroll: true });
            } else if (e.key === 'Tab') {
                // Tab closes the menu and lets focus advance naturally.
                onClose();
            }
        },
        [highlightedIndex, moveHighlight, activate, onClose],
    );

    return (
        <div
            ref={rootRef}
            role="menu"
            aria-label={label}
            aria-activedescendant={
                highlightedIndex >= 0 && items[highlightedIndex] !== undefined
                    ? itemId(items[highlightedIndex])
                    : undefined
            }
            tabIndex={-1}
            onKeyDown={handleKeyDown}
            className={cn(
                'fixed z-50 min-w-[12rem] rounded-md border border-border bg-surface',
                'py-1 shadow-md outline-none',
            )}
            style={position}
        >
            {items.map((item, idx) => (
                <ContextMenuRow
                    key={item.id}
                    id={itemId(item)}
                    item={item}
                    highlighted={idx === highlightedIndex}
                    onHover={() => {
                        if (item.disabled) return;
                        highlightMoved.current = true;
                        setHighlightedIndex(idx);
                    }}
                    onClick={() => activate(idx)}
                />
            ))}
        </div>
    );
}

interface ContextMenuRowProps {
    id: string;
    item: ContextMenuItem;
    highlighted: boolean;
    onHover: () => void;
    onClick: () => void;
}

function ContextMenuRow({ id, item, highlighted, onHover, onClick }: ContextMenuRowProps): ReactNode {
    return (
        <button
            id={id}
            type="button"
            role="menuitem"
            disabled={item.disabled}
            title={item.title}
            onMouseEnter={onHover}
            onClick={onClick}
            className={cn(
                'flex w-full items-center justify-between px-3 py-1.5 text-left text-sm',
                'transition-colors',
                item.disabled
                    ? 'cursor-not-allowed opacity-50'
                    : 'cursor-pointer',
                !item.disabled && highlighted && 'bg-accent-soft/40',
                item.danger ? 'text-state-danger' : 'text-text',
            )}
        >
            <span>{item.label}</span>
            {item.shortcutHint ? (
                // aria-hidden: the hint is adjacent text with no separator, so
                // it concatenates straight onto the label in the accessible
                // name — a screen reader was announcing "EditEnter",
                // "Duplicate⌘D" and "DeleteDel". The glyph is decoration for
                // the eye; the keystroke it names is bound elsewhere or (for
                // ⌘D) not at all.
                <span aria-hidden className="ml-4 text-[0.6875rem] text-text-muted">
                    {item.shortcutHint}
                </span>
            ) : null}
        </button>
    );
}
