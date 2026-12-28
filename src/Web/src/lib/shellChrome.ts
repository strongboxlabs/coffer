import { createContext, useContext, useLayoutEffect } from 'react';

/**
 * What the signed-in shell lets a page ask of its chrome. Today one thing: hide the rail.
 *
 * WHY IT EXISTS. The rail is a sibling of the page inside AuthedOutlet, so a page cannot
 * drop it by itself. A page that draws its own full-screen frame (the phone layouts) asks
 * the shell to leave the rail out while it is on screen. The desktop pages never ask, and
 * the shell renders exactly what it did before.
 *
 * `hide` is a counter, not a flag: two pages that ask at once (a page and a screen it
 * hosts) each hand back what they asked, so the rail returns only when the last one
 * has gone. It returns the function that takes the request back.
 *
 * Null outside the shell: a page asking there has no rail to hide, and asking does nothing.
 */
export const ShellChromeContext = createContext<{ hideRail: () => () => void } | null>(null);

/** Whether the rail is hidden, read by the shell's own rail slot. */
export const RailHiddenContext = createContext<boolean>(false);

/**
 * Hides the rail while the calling component is mounted. Runs in a layout effect, so the
 * rail is gone before the browser paints the page that asked, and is back when the page
 * unmounts (a move to a page that does not ask, or to another ledger account, ends with
 * the rail on screen).
 */
export function useHideRail(): void {
    const chrome = useContext(ShellChromeContext);
    useLayoutEffect(() => {
        if (chrome === null) return;
        return chrome.hideRail();
    }, [chrome]);
}

/** True while at least one mounted page has asked for the rail to be hidden. */
export function useRailHidden(): boolean {
    return useContext(RailHiddenContext);
}
