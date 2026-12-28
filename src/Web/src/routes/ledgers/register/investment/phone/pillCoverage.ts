/**
 * How many pixels of the list's foot the floating New transaction button covers: from the
 * top of its wrapper to the bottom of the scroller. Zero when the button is not drawn
 * (a viewer, selecting, Holdings) or does not reach into the scroller. Measured when an
 * arrival's scroll settles, so the device's bottom inset and the button's size are what
 * they are then.
 */
export function pillCoverage(scroller: HTMLElement, pill: HTMLElement | null): number {
    if (pill === null) return 0;
    return Math.max(0, scroller.getBoundingClientRect().bottom - pill.getBoundingClientRect().top);
}
