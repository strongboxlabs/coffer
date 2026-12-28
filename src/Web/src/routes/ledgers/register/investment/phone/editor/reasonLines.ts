/** The most reasons the footer prints; the rest are counted. */
export const MAX_REASONS = 3;

/**
 * Why Save is off, as the footer prints it: the first `MAX_REASONS` sentences, then
 * "and N more" for the rest. Nothing while Save is available (no reasons).
 */
export function reasonLines(reasons: readonly string[]): string[] {
    if (reasons.length <= MAX_REASONS) return [...reasons];
    return [...reasons.slice(0, MAX_REASONS), `and ${reasons.length - MAX_REASONS} more`];
}
