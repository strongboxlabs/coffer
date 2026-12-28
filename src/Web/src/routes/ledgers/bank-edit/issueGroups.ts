import type { CounterpartyWords } from '@/lib/counterparty';

import type { PostingIssue, PostingIssueKind } from './validation';

/**
 * The split editor's defects, grouped by what is wrong rather than listed per posting.
 * Lifted out of the splits grid's issue strip (bank-edit/fields/SplitsGrid.tsx) so the
 * desktop strip and the phone's issue summary group the same way, from one function.
 *
 * Grouping is the difference between a sentence a reader can act on and one they have to
 * parse: eight blank amounts listed per posting are eight clauses naming eight postings,
 * the same information spread over a paragraph. "Enter an amount: 4, 7, 11" is one clause
 * and the numbers are the work queue.
 */
export interface IssueGroup {
    kind: PostingIssueKind;
    /** The group's heading: the rule's own words, or a second amount's sentence. */
    label: string;
    /** The defects in the group, in the order the issues arrive in. */
    hits: readonly PostingIssue[];
}

/**
 * Rule order, not encounter order: the two fixed groups keep the same left-to-right
 * position whichever defect happens to appear first, so the strip does not reshuffle itself
 * while the user fixes rows.
 *
 * A missing second amount follows them, one group per sentence, headed by the field's own
 * sentence (its hint): the sentence names the currency, the account and which way the money
 * went, so lines share a group only when all three agree (ADR-0114 D14). Those groups follow
 * the current first line of each, the order the issues arrive in, so two of them can swap
 * places when one group's first line is fixed and its later lines are not; the two fixed
 * groups never move.
 *
 * Empty when nothing is wrong.
 */
export function issueGroups(
    issues: readonly PostingIssue[],
    counterparty: Pick<CounterpartyWords, 'withArticle'>,
): IssueGroup[] {
    const fixed: readonly { kind: PostingIssueKind; label: string }[] = [
        { kind: 'amount', label: 'Enter an amount' },
        { kind: 'counterparty', label: `Pick ${counterparty.withArticle}` },
    ];
    const secondLabels = [...new Set(issues.filter((i) => i.kind === 'second').map((i) => i.hint))];
    return [
        ...fixed.map(({ kind, label }) => ({ kind, label, hits: issues.filter((i) => i.kind === kind) })),
        ...secondLabels.map((label) => ({
            kind: 'second' as const,
            label,
            hits: issues.filter((i) => i.kind === 'second' && i.hint === label),
        })),
    ].filter((g) => g.hits.length > 0);
}
