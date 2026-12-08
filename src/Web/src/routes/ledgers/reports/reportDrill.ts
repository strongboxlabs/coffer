import type { ReportDrill, ReportDrillGroup, ReportDrillWindow, ReportGroupBy } from '@/types/report';

import type { GroupNameParts } from './groupLabel';
import type { PivotRow } from './reportPivot';

/**
 * What a figure on a report is made of, as the drill-down asks for it (ADR-0117 D2,
 * `GET /reports/lines`).
 *
 * A figure is a group, a period (or the whole range) and a window. The lines it
 * opens are read with the SAME request that drew the figure, plus these three, so
 * the server builds every exclusion itself: the browser never lists what Other
 * holds, or what a rolled-up parent's subtree is.
 */

/** The group a figure belongs to, by the one lines parameter that names it (ReportDrillGroup). */
export type DrillGroup = ReportDrillGroup;

/** This window's figure, or the compared window's (a Previous figure): `drillWindow`. */
export type DrillWindow = ReportDrillWindow;

/** One clicked figure: what the lines endpoint is asked for, and how the report showed it. */
export interface DrillTarget extends ReportDrill {
    group: DrillGroup;
    /** The group's name, as its row or series shows it whole: "Total", "Other (3)", "Parent/Child". */
    name: GroupNameParts;
    /** The period's label (`2026-05`, `2026-Q2`, `2026`, `2026-05-14`), or null for the whole range. */
    period: string | null;
    window: DrillWindow;
    /** The figure as the report shows it: null where it reads "no rate". */
    amount: number | null;
    /** The figure's currency: an account's own when grouped by account, else the reporting one. */
    currencyCode: string;
}

/**
 * The group a row's figures drill into, or null for a row no lines parameter can
 * name: a category kind the server sent without its kind.
 */
export function drillGroupOf(row: Pick<PivotRow, 'groupId' | 'name' | 'noPayee' | 'kind'>, groupBy: ReportGroupBy): DrillGroup | null {
    switch (groupBy) {
        case 'Payee':
            return row.noPayee ? { by: 'noPayee' } : { by: 'payee', payee: row.name };
        case 'Tag':
            return row.groupId !== null ? { by: 'group', groupId: row.groupId } : { by: 'untagged' };
        case 'CategoryKind':
            return row.kind ? { by: 'kind', kind: row.kind } : null;
        case 'Category':
        case 'Account':
            return row.groupId !== null ? { by: 'group', groupId: row.groupId } : null;
    }
}

/**
 * Whether a figure counts a transaction once for each tag it carries: a Tag report's
 * Total (any period's, or the whole range's) and its Other. Its lines are one per
 * transaction and tag it counts under, each naming that tag, so they add up to the
 * figure (ADR-0117 D3). A tag's own row counts each transaction once.
 */
export function countsPerTag(groupBy: ReportGroupBy, group: DrillGroup): boolean {
    return groupBy === 'Tag' && (group.by === 'total' || group.by === 'rest');
}

const sameGroup = (a: DrillGroup, b: DrillGroup): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Whether two targets are the same figure: the same group, period and window. */
export function sameFigure(a: DrillTarget | null | undefined, b: DrillTarget): boolean {
    return a != null && a.period === b.period && a.window === b.window && sameGroup(a.group, b.group);
}

/** The hint a figure that opens its transactions carries (decided: no count, which would be a figure per cell). */
export const DRILL_HINT = 'Click for transactions';
