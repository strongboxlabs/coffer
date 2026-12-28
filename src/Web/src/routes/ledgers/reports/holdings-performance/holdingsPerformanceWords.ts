/**
 * The words the Holdings performance table keeps in titles and tags (ADR-0135): what the desktop says when a
 * header or a tag is hovered, and what the phone prints in words under the table (a touch has no hover). One
 * text for both, so neither can say it another way.
 */

/** What the desktop says on a row's tick when nothing was held at a period end to draw a line from. */
export const NO_LINE_WORDS = 'Nothing was held at a period end, so there is no line to draw';

/** What a column's header says when it is hovered, and what the phone prints under the table. */
export const COLUMN_WORDS = {
    income: 'Income net of fees posted against the holding',
    totalReturn: 'Time-weighted return over the days the holding was held',
    aYear: 'Total return as a yearly rate; given once at least a year was covered',
} as const;

export const benchmarkColumnWords = (symbol: string): string =>
    `Total return less ${symbol}'s over the same days, in percentage points`;

export const AT_COST_WORDS = 'This holding has no price at the start or the end of the window: it is valued at its cost.';
