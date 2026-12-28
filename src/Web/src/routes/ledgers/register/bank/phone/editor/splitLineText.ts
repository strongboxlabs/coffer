/** The words a split line's card and sheet share. */

/** The desktop's placeholder for a counterparty not picked yet (`PostingRowEditor`). */
export const COUNTERPARTY_PLACEHOLDER = 'Category or account…';

/** The first line of a memo, for the card's second line. */
export function firstMemoLine(memo: string): string {
    return memo.split(/\r?\n/).find((line) => line.trim() !== '')?.trim() ?? '';
}

/** "1 tag" or "N tags"; null for none. */
export function tagCountLabel(count: number): string | null {
    if (count === 0) return null;
    return count === 1 ? '1 tag' : `${count} tags`;
}
