/**
 * What a line chart's tap selection shares (ADR-0135): the layer that hears the tap lives in
 * `TouchSelectLayer.tsx` (a component file holds components only) and is re-exported here, so a chart takes
 * both from one place.
 */
export { TouchSelectLayer } from './TouchSelectLayer';

/** The index among `centres` nearest `at`, counting only the indices `eligible` allows; null when none is. */
export function nearestEligible(
    at: number,
    count: number,
    centre: (i: number) => number,
    eligible: (i: number) => boolean,
): number | null {
    let best: number | null = null;
    for (let i = 0; i < count; i++) {
        if (!eligible(i)) continue;
        if (best === null || Math.abs(centre(i) - at) < Math.abs(centre(best) - at)) best = i;
    }
    return best;
}
