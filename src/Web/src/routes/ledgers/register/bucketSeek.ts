import type { IndexBucketDto } from '@/lib/types/register';

// Date jump: a typed date resolved to the month of the register that holds the nearest
// activity. Shared by every surface that offers "Jump to date", so the nearest-month
// rule and the two sentences it can answer with are decided once. Pure module (no React).

/** The refusal when no date was given. */
export const JUMP_PICK_A_DATE = 'Pick a date.';

/** The refusal when the register has no month to land on. */
export const JUMP_NO_TRANSACTIONS_NEAR = 'No transactions near that date.';

/** What a jump to a typed date comes to: a month to seek to, or the sentence saying why not. */
export type JumpResolution =
    | { readonly ok: true; readonly bucket: IndexBucketDto }
    | { readonly ok: false; readonly message: string };

/**
 * Resolve a jump to `value`, the YYYY-MM-DD an `<input type="date">` holds (empty when
 * none is picked). Only the year and month count; the day is dropped. The target is the
 * bucket of that month, else the nearest month with activity.
 */
export function resolveJumpTarget(
    value: string,
    buckets: readonly IndexBucketDto[],
): JumpResolution {
    if (!value) return { ok: false, message: JUMP_PICK_A_DATE };
    const bucket = findNearestBucket(buckets, value.slice(0, 7));
    if (!bucket) return { ok: false, message: JUMP_NO_TRANSACTIONS_NEAR };
    return { ok: true, bucket };
}

/**
 * Find the bucket closest to the target `yearMonth` (yyyy-MM string).
 * Exact match wins; otherwise picks the nearest by month delta. Returns
 * null only when the bucket list is empty.
 */
export function findNearestBucket(
    buckets: readonly IndexBucketDto[],
    targetYearMonth: string,
): IndexBucketDto | null {
    if (buckets.length === 0) return null;
    const exact = buckets.find((b) => b.yearMonth === targetYearMonth);
    if (exact) return exact;

    const targetMonths = yearMonthToAbsoluteMonths(targetYearMonth);
    if (targetMonths == null) return buckets[0]!;

    let best = buckets[0]!;
    let bestDelta = Math.abs(
        yearMonthToAbsoluteMonths(best.yearMonth)! - targetMonths,
    );
    for (let i = 1; i < buckets.length; i++) {
        const m = yearMonthToAbsoluteMonths(buckets[i].yearMonth);
        if (m == null) continue;
        const delta = Math.abs(m - targetMonths);
        if (delta < bestDelta) {
            bestDelta = delta;
            best = buckets[i]!;
        }
    }
    return best;
}

/**
 * Which month of a date track a pointer is over: `offset` is its distance from the
 * track's top edge, the track `trackHeight` tall and holding `count` months of equal
 * height. Clamped to the track; the first month for a track with no height yet.
 */
export function bucketIndexAtOffset(offset: number, trackHeight: number, count: number): number {
    if (trackHeight <= 0 || count <= 0) return 0;
    return Math.max(0, Math.min(count - 1, Math.floor(offset / (trackHeight / count))));
}

/**
 * `2024-03` → `Mar 2024`, in the browser's locale, so a track's pill and its
 * accessible value read the month as the rest of the page does. A value that is not a
 * year-month is returned as it came.
 */
export function formatYearMonthLong(yearMonth: string): string {
    const [yearStr, monthStr] = yearMonth.split('-');
    const year = Number.parseInt(yearStr, 10);
    const month = Number.parseInt(monthStr, 10);
    if (!Number.isFinite(year) || !Number.isFinite(month)) return yearMonth;
    // Day=1 is a placeholder — only { year, month } is rendered.
    return new Date(year, month - 1, 1).toLocaleString(undefined, { month: 'short', year: 'numeric' });
}

export function yearMonthToAbsoluteMonths(yearMonth: string): number | null {
    const [y, m] = yearMonth.split('-');
    const year = Number.parseInt(y, 10);
    const month = Number.parseInt(m, 10);
    if (!Number.isFinite(year) || !Number.isFinite(month)) return null;
    return year * 12 + (month - 1);
}
