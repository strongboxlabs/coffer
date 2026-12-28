/**
 * The badge a read-only investment row carries ("↗ Investment", "↗ Split"): where the row
 * is edited. The register's row and the phone's card draw this one badge; `words` is
 * `readOnlyBadgeFact`'s.
 */
export function ReadOnlyBadge({ words }: { words: { text: string; sentence: string } }) {
    return (
        <span
            className="inline-flex shrink-0 items-center rounded bg-accent-soft px-1 py-px text-[0.625rem] font-medium uppercase tracking-wide text-accent"
            title={words.sentence}
        >
            {words.text}
        </span>
    );
}
