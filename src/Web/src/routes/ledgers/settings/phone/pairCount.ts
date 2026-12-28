/**
 * The count beside a list's title as the hub's sections print it (`LedgerHubSection`): how many are
 * loaded, and with a total that differs from it "loaded / total", so the reader sees how far down a
 * paged list they are.
 */
export function pairCountText(count: number, totalCount: number): string {
    return totalCount !== count ? `${count} / ${totalCount}` : String(count);
}
