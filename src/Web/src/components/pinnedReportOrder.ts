import type { PinnedReport } from '@/types/report';

/**
 * The order of a reader's pinned reports (ADR-0104 D2 and D3): pure rules the
 * rail's drag and its Move up / Move down share, so the two can never put a pin in
 * different places.
 *
 * THE WHOLE LIST MOVES, NOT THE LIST DRAWN. The server takes the reader's every pin
 * in its new order and refuses a list that is not exactly theirs (ADR-0104 D3). The
 * rail draws fewer: a catalog pin whose key this build no longer knows is left out,
 * and catalog pins and saved ones are drawn as two lists. So a move is made in the
 * whole list, relative to the pin it was dropped on, and a pin the rail does not draw
 * keeps its place beside the ones it sat between.
 */

/** A pin's identity in the rail: its saved report's id, else its catalog key. */
export function pinKey(pin: PinnedReport): string {
    return pin.savedReportId !== null ? `saved:${pin.savedReportId}` : `catalog:${pin.catalogKey}`;
}

/**
 * The whole list with `moving` taking `target`'s place: after it when it came from
 * above (a move down), before it when it came from below (a move up), as a dragged
 * row lands where it is dropped. Every other pin keeps its order. The list is
 * returned unchanged, as a copy, when either key is not in it or the two are the
 * same pin. `sortOrder` is renumbered to the new positions, as the server stores
 * them.
 */
export function movePin(all: readonly PinnedReport[], moving: string, target: string): PinnedReport[] {
    const from = all.findIndex((p) => pinKey(p) === moving);
    const to = all.findIndex((p) => pinKey(p) === target);
    if (from < 0 || to < 0 || from === to) return [...all];
    const out = [...all];
    const [pin] = out.splice(from, 1);
    // With `moving` taken out, `to` is the slot just after the target when the
    // target was below it, and the target's own slot when it was above.
    out.splice(to, 0, pin!);
    return out.map((p, i) => ({ ...p, sortOrder: i }));
}

/**
 * The pin a Move up (-1) or Move down (+1) trades places with: its neighbour in the
 * list the rail draws it in, or null at that list's end.
 */
export function neighbourOf(drawn: readonly string[], key: string, step: -1 | 1): string | null {
    const at = drawn.indexOf(key);
    if (at < 0) return null;
    return drawn[at + step] ?? null;
}

/** The whole list without one pin, renumbered, as the server leaves it after an unpin. */
export function withoutPin(all: readonly PinnedReport[], key: string): PinnedReport[] {
    return all.filter((p) => pinKey(p) !== key).map((p, i) => ({ ...p, sortOrder: i }));
}

/**
 * Where a row dragged over `target` would land, for the insertion line: below the
 * target when the dragged row comes from above it, above when it comes from below.
 * Null when the two are the same row or either is not in the list drawn.
 */
export function dropSide(drawn: readonly string[], moving: string, target: string): 'before' | 'after' | null {
    const from = drawn.indexOf(moving);
    const to = drawn.indexOf(target);
    if (from < 0 || to < 0 || from === to) return null;
    return from < to ? 'after' : 'before';
}
