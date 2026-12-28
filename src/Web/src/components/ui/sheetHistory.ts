import { useEffect, useLayoutEffect, useRef } from 'react';

/**
 * Back closes the top sheet and nothing else (the phone's sheets, ADR-0132).
 *
 * Each open sheet owns one browser history entry. The entry carries state only (a depth
 * number under `KEY`): the address, search and hash stay as they are, so a reload shows the
 * page and never a sheet, and no route has a key for one. The browser's Back, an Android
 * gesture included, pops the newest entry, and the sheet that owned it closes; the page
 * under it, and any sheet under that, stay. A sheet closed any other way (its Close, a
 * backdrop press, Escape, the work finishing) gives its entry back, so the history does not
 * grow with every sheet opened and closed.
 *
 * The router (TanStack) accepts a state-only entry of its own (`history.push(href, state)`),
 * but a sheet is not always inside a router, and the router already watches `pushState`
 * and `popstate` on the window, so the sheets push the entry themselves, keeping the
 * router's own index in step (`__TSR_index`) so its Back and Forward arithmetic stays right.
 *
 * One rule keeps it honest: the history is only ever brought in line with the stack of open
 * sheets (`reconcile`), after the open or the close that changed the stack. Entries are
 * pushed up to its depth and popped down to it, never counted, so an effect that runs twice
 * (StrictMode), two sheets closing in one render, and a sheet opening as another closes all
 * settle on the same history.
 */

/** The state key that marks an entry as a sheet's, holding its depth (1 for the first sheet). */
const KEY = '__cofferSheet';
/** The router's own index of an entry in the session history (`@tanstack/history`). */
const ROUTER_INDEX = '__TSR_index';

interface OpenSheet {
    /** Closes the sheet: what a Back onto the entry below it asks of it. */
    close: () => void;
    /** The sheet cannot be closed now (a save is in flight): a Back is undone. */
    blocked: () => boolean;
    closing: boolean;
}

/** Open sheets, oldest first; a sheet's depth is its place here, counted from 1. */
const stack: OpenSheet[] = [];
/** A pop this module asked for is under way: its `popstate` is not the user's. */
let popping = false;
let popGuard: ReturnType<typeof setTimeout> | undefined;
let listening = false;
let scheduled = false;

/**
 * How many sheet entries are on top of the page right now: the depth the current history
 * entry carries (0 on a page's own entry). The one reader of the entries' marker, for code
 * outside this module that must give them back (`routes/ledgers/phone/GoToLeave`).
 */
export function sheetEntriesOpen(): number {
    const state: unknown = window.history.state;
    const depth = typeof state === 'object' && state !== null
        ? (state as Record<string, unknown>)[KEY]
        : undefined;
    return typeof depth === 'number' ? depth : 0;
}

function pushEntry(depth: number): void {
    const state: unknown = window.history.state;
    const base: Record<string, unknown> = typeof state === 'object' && state !== null
        ? { ...(state as Record<string, unknown>) }
        : {};
    const index = base[ROUTER_INDEX];
    if (typeof index === 'number') base[ROUTER_INDEX] = index + 1;
    base[KEY] = depth;
    window.history.pushState(base, '');
}

/** Brings the history in line with the open sheets: the one place an entry is pushed or popped. */
function reconcile(): void {
    if (popping) return;
    const have = sheetEntriesOpen();
    const want = stack.length;
    if (have > want) {
        popping = true;
        // A pop whose `popstate` never arrives (nothing to go back to) must not hold the
        // history for good.
        popGuard = setTimeout(() => {
            popping = false;
            popGuard = undefined;
            reconcile();
        }, 1000);
        window.history.go(want - have);
        return;
    }
    for (let depth = have + 1; depth <= want; depth += 1) {
        pushEntry(depth);
        // A sheet that stayed open through a Back it refused is not closing any more.
        stack[depth - 1]!.closing = false;
    }
}

function scheduleReconcile(): void {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
        scheduled = false;
        reconcile();
    });
}

function onPopState(): void {
    if (popping) {
        // The pop this module asked for has arrived.
        popping = false;
        if (popGuard !== undefined) clearTimeout(popGuard);
        popGuard = undefined;
        reconcile();
        return;
    }
    const depth = sheetEntriesOpen();
    // A Forward onto an entry whose sheet is gone: step back off it.
    if (depth > stack.length) {
        reconcile();
        return;
    }
    // Back (or a jump over several entries): every sheet above the entry now current closes,
    // newest first. A sheet that cannot close now keeps its place, and the history is
    // brought back up to it.
    for (let i = stack.length - 1; i >= depth; i -= 1) {
        const sheet = stack[i]!;
        if (sheet.blocked()) {
            reconcile();
            return;
        }
        if (!sheet.closing) {
            sheet.closing = true;
            sheet.close();
        }
    }
}

function listen(): void {
    if (listening) return;
    listening = true;
    window.addEventListener('popstate', onPopState);
}

function openSheet(sheet: OpenSheet): () => void {
    listen();
    stack.push(sheet);
    scheduleReconcile();
    return () => {
        const at = stack.indexOf(sheet);
        if (at >= 0) stack.splice(at, 1);
        scheduleReconcile();
    };
}

/**
 * Drops an entry left behind by a sheet that was open when the page was reloaded: the page
 * shows no sheet, so the entry it was reloaded on has nothing to close, and a Back onto the
 * entry below would do nothing. Called once per page load by the root layout, so it holds on
 * whichever route the page was reloaded to.
 */
export function dropStaleSheetEntry(): void {
    if (stack.length === 0) reconcile();
}

/**
 * Gives a sheet its history entry while it is open, and closes it when the browser's Back
 * pops the entry (above). Modal calls it for every sheet it seats.
 *
 * `onClose` is the sheet's own close, the one its Close button calls. `blocked` says the
 * sheet cannot be closed now (a save in flight): Back then leaves it open, as its Close
 * and Escape do.
 */
export function useSheetHistory(enabled: boolean, onClose: () => void, blocked = false): void {
    const latest = useRef({ onClose, blocked });
    useLayoutEffect(() => {
        latest.current = { onClose, blocked };
    });
    useEffect(() => {
        if (!enabled) return undefined;
        return openSheet({
            close: () => latest.current.onClose(),
            blocked: () => latest.current.blocked,
            closing: false,
        });
    }, [enabled]);
}
