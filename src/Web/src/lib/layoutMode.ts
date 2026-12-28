// Which layout this browser draws: the desktop screens or the phone screens.
//
// PER BROWSER, in localStorage, like theme and density (lib/theme.ts) and the
// rail width (lib/sidebarRail.ts): a layout depends on the screen it was chosen
// on, and a server value would arrive after the first paint. The same try/catch
// as those two: localStorage throws rather than returning null in a private
// window and in some embedded webviews, and a layout preference must never take
// the page down with it. A failed write still applies for the session.
//
// The preference has three values. 'auto' follows the device and is the
// default, so it is stored as nothing: setting 'auto' removes the key, and an
// absent, hand-edited or stale value reads as 'auto'.
//
// Every page route has a phone drawing: the four public pages (sign-in, recovery-code
// sign-in, setup, invite), the ledger hub, the Moneydance import message, the Overview,
// the registers (an investment account's, and every other account type's, which includes
// a category) with their transaction editors, Structure (Accounts, Categories, Tags and a
// tag's page), Budget, Reminders, the reports catalog and a report, the securities catalog
// and a security's page, the ledger's Settings, System, Account security and the OAuth
// consent page. Each route is mounted through a dispatcher, and the list of routes that
// draw the desktop layout on a phone is empty. Only the layouts, the /launch forwarding
// step and the dev-only token catalogue are no pages with a phone drawing
// (router.phoneRoutes.test.ts walks every route and names each exclusion). The signed-in
// phone pages hide the rail (useHideRail); the Go to sheet or the page's own back control
// stands in for it. The preference still decides: 'desktop' draws the desktop layout on a
// phone (ADR-0132, ADR-0134, ADR-0135).
//
// The device rule reads the browser window, so a tablet in split view or a folded foldable
// counts as a phone, and the layout follows the window live. It holds still while an editor or
// a sheet is open (holdLayout), so a window change never drops a draft.

import { useCallback, useEffect, useSyncExternalStore } from 'react';

export const LAYOUT_STORAGE_KEY = 'coffer.layout';

export type LayoutPreference = 'auto' | 'desktop' | 'phone';
export type Layout = 'desktop' | 'phone';

/**
 * The longest short side, in CSS px, of a phone. 600 dp is the common
 * compact-width breakpoint (the size class below which a handset is
 * conventionally told apart from a tablet); it is a platform convention, not a
 * number tuned to any device.
 */
export const PHONE_MAX_SHORT_SIDE_PX = 599;

/**
 * A phone is a coarse pointer AND a short side under 600 CSS px. The short side
 * is whichever of width and height is smaller, so a phone held sideways is
 * still a phone, and a narrow desktop window (a fine pointer) is not.
 */
export const PHONE_DEVICE_QUERY =
    `(pointer: coarse) and (max-width: ${PHONE_MAX_SHORT_SIDE_PX}px), ` +
    `(pointer: coarse) and (max-height: ${PHONE_MAX_SHORT_SIDE_PX}px)`;

/**
 * Whether 'auto' follows the device: with it, a phone device resolves 'auto' to
 * the phone layout and every other device to desktop. 'phone' and 'desktop'
 * force a layout whatever this says. False would resolve 'auto' to desktop on
 * every device, the switch to hold the phone screens back.
 */
const AUTO_FOLLOWS_DEVICE: boolean = true;

/** Absent, hand-edited and stale values all read as 'auto'. */
export function coerceLayoutPreference(raw: unknown): LayoutPreference {
    return raw === 'desktop' || raw === 'phone' ? raw : 'auto';
}

/**
 * The layout to draw. 'phone' and 'desktop' force; 'auto' is the phone layout on
 * a phone device (AUTO_FOLLOWS_DEVICE) and desktop on every other device.
 */
export function resolveLayout(preference: LayoutPreference, deviceIsPhone: boolean): Layout {
    if (preference === 'auto') return AUTO_FOLLOWS_DEVICE && deviceIsPhone ? 'phone' : 'desktop';
    return preference;
}

// What a write that storage refused would have stored. It lets the choice take
// effect for this session (and in this tab only) when storage will not keep it.
// A later successful write, or a 'storage' event from another tab, supersedes it.
let unsaved: LayoutPreference | null = null;

const listeners = new Set<() => void>();

function notify(): void {
    for (const listener of [...listeners]) listener();
}

/** The stored preference; 'auto' when none is stored or storage cannot be read. */
export function readLayoutPreference(): LayoutPreference {
    if (unsaved !== null) return unsaved;
    try {
        return coerceLayoutPreference(window.localStorage.getItem(LAYOUT_STORAGE_KEY));
    } catch {
        return 'auto';
    }
}

/**
 * Remember a preference and tell every mounted useLayoutMode in this tab.
 * 'auto' is stored as nothing. A write that storage refuses is not an error:
 * the choice applies until the page is reloaded.
 */
export function writeLayoutPreference(preference: LayoutPreference): void {
    try {
        if (preference === 'auto') window.localStorage.removeItem(LAYOUT_STORAGE_KEY);
        else window.localStorage.setItem(LAYOUT_STORAGE_KEY, preference);
        unsaved = null;
    } catch {
        unsaved = preference;
    }
    notify();
}

function subscribePreference(onChange: () => void): () => void {
    listeners.add(onChange);
    const onStorage = (event: StorageEvent) => {
        // key is null when another tab cleared all of storage.
        if (event.key !== null && event.key !== LAYOUT_STORAGE_KEY) return;
        unsaved = null;
        onChange();
    };
    window.addEventListener('storage', onStorage);
    return () => {
        listeners.delete(onChange);
        window.removeEventListener('storage', onStorage);
    };
}

/** Whether this device is a phone; false where matchMedia does not exist. */
export function readDeviceIsPhone(): boolean {
    try {
        if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
        return window.matchMedia(PHONE_DEVICE_QUERY).matches;
    } catch {
        return false;
    }
}

// The device rule is read from the browser window, and the window changes under a person: a
// foldable opens or closes, a tablet enters or leaves split view, a browser shrinks its viewport
// for the on-screen keyboard. Each change would swap the page for the other layout and drop an
// editor's draft with it. So while anything holds the layout (an editor open, a sheet open), the
// device reads as it did when the first hold began, and the change that arrived meanwhile is
// applied once the last hold is released.
let holds = 0;
let heldDevice = false;
const holdListeners = new Set<() => void>();

/**
 * Keeps the layout where it is until the returned release is called. Holds stack: the layout
 * is free to follow the device again when every one is released. Release is idempotent.
 */
export function holdLayout(): () => void {
    if (holds === 0) heldDevice = readDeviceIsPhone();
    holds += 1;
    let released = false;
    return () => {
        if (released) return;
        released = true;
        holds -= 1;
        if (holds === 0) for (const listener of [...holdListeners]) listener();
    };
}

/** Holds the layout while `active`; for a component whose draft a layout swap would drop. */
export function useLayoutHold(active = true): void {
    useEffect(() => (active ? holdLayout() : undefined), [active]);
}

function readHeldDeviceIsPhone(): boolean {
    return holds > 0 ? heldDevice : readDeviceIsPhone();
}

function subscribeDevice(onChange: () => void): () => void {
    holdListeners.add(onChange);
    const unsubscribeMedia = subscribeMedia(onChange);
    return () => {
        holdListeners.delete(onChange);
        unsubscribeMedia();
    };
}

function subscribeMedia(onChange: () => void): () => void {
    let query: MediaQueryList | null = null;
    try {
        if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
            query = window.matchMedia(PHONE_DEVICE_QUERY);
        }
    } catch {
        query = null;
    }
    if (query === null) return () => {};
    const list = query;
    if (typeof list.addEventListener === 'function') {
        list.addEventListener('change', onChange);
        return () => list.removeEventListener('change', onChange);
    }
    // Older Safari only has the deprecated pair.
    list.addListener(onChange);
    return () => list.removeListener(onChange);
}

function readServerPreference(): LayoutPreference {
    return 'auto';
}

function readServerDevice(): boolean {
    return false;
}

export interface LayoutMode {
    /** What the person chose; 'auto' when they have not. */
    preference: LayoutPreference;
    setPreference: (preference: LayoutPreference) => void;
    /** Whether this device is a phone (coarse pointer, short side under 600 px). */
    deviceIsPhone: boolean;
    /** The layout to draw: the preference resolved against the device. */
    layout: Layout;
}

export function useLayoutMode(): LayoutMode {
    const preference = useSyncExternalStore(subscribePreference, readLayoutPreference, readServerPreference);
    const deviceIsPhone = useSyncExternalStore(subscribeDevice, readHeldDeviceIsPhone, readServerDevice);
    const setPreference = useCallback((next: LayoutPreference) => writeLayoutPreference(next), []);
    return { preference, setPreference, deviceIsPhone, layout: resolveLayout(preference, deviceIsPhone) };
}
