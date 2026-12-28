// What Tab can reach inside a dialog's panel. Modal's focus trap cycles through it, and a
// dialog that opens on a heading (which is not tabbable) wraps its backward Tab with it.

export const FOCUSABLE =
    'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** The focusable controls of a panel that are drawn, in document order. */
export function tabbablesOf(panel: HTMLElement): HTMLElement[] {
    return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
}

/**
 * A dialog that opens on a heading wraps its backward Tab with this, on the heading's
 * keydown: Modal's trap wraps only from the first or last control, and the heading is
 * neither, so Shift+Tab from it would leave for the page behind. Moves focus to the last
 * control of `container` and returns true when it took the key.
 */
export function keepBackwardTabInside(
    event: { key: string; shiftKey: boolean; preventDefault: () => void },
    container: HTMLElement | null,
): boolean {
    if (event.key !== 'Tab' || !event.shiftKey || container === null) return false;
    const last = tabbablesOf(container).at(-1);
    if (last === undefined) return false;
    event.preventDefault();
    last.focus();
    return true;
}
