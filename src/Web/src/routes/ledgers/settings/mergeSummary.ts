/** What a tag merge reported back, named for the confirmation the Tags panel shows. */
export interface MergeSummary {
    from: string;
    into: string;
    assignmentsMoved: number;
    /** Saved reports the merging user can see that now filter on `into`. Another
     *  member's private report is repointed too, and never counted here. */
    savedReportsRepointed: number;
}

/** What a category merge reported back, named for the confirmation the Categories panel shows. */
export interface CategoryMergeSummary {
    /** The merged-away category's path, and the destination's. */
    from: string;
    into: string;
    transactionsMoved: number;
    childrenReparented: number;
    /** As {@link MergeSummary.savedReportsRepointed}. */
    savedReportsRepointed: number;
}

/** The confirmation line after a merge: what moved, and which saved reports followed. */
export function mergeSummaryText(s: MergeSummary): string {
    const moved = `${s.assignmentsMoved} tag assignment${s.assignmentsMoved === 1 ? '' : 's'} moved`;
    return `Merged “${s.from}” into “${s.into}”: ${moved}${savedReportsClause(s.savedReportsRepointed, s.into)}.`;
}

/** The confirmation line after a category merge, in the tag merge's words. */
export function categoryMergeSummaryText(s: CategoryMergeSummary): string {
    const transactions = `${s.transactionsMoved} transaction${s.transactionsMoved === 1 ? '' : 's'}`;
    const children = s.childrenReparented > 0
        ? ` and ${s.childrenReparented} sub-categor${s.childrenReparented === 1 ? 'y' : 'ies'}`
        : '';
    return `Merged “${s.from}” into “${s.into}”: ${transactions}${children} moved`
        + `${savedReportsClause(s.savedReportsRepointed, s.into)}.`;
}

/** The saved reports that followed a merge, as a clause; nothing when none did. */
function savedReportsClause(n: number, into: string): string {
    return n > 0 ? `; ${n} saved report${n === 1 ? ' now filters' : 's now filter'} on “${into}”` : '';
}
