import { describe, expect, it } from 'vitest';

import * as options from './reportControlOptions';
import * as labels from './reportControlLabels';

// The one copy of the report controls' choices the desktop's selects and the phone's sheets both
// read: the values the views declared privately before, and nothing else in the module.

describe('reportControlOptions', () => {
    it('exports exactly the seven option lists the constants contract names', () => {
        expect(Object.keys(options).sort()).toEqual(
            ['BUCKETS', 'COMPARES', 'DATE_BASES', 'GROUPS', 'MEASURES', 'TOP_N', 'TRANSACTION_SORTS'],
        );
    });

    it('holds the values the aggregation and the Transactions report offered', () => {
        expect(options.MEASURES).toEqual(['Spending', 'Income', 'Net']);
        expect(options.GROUPS).toEqual(['Category', 'Account', 'Payee', 'Tag', 'CategoryKind']);
        expect(options.BUCKETS).toEqual(['None', 'Day', 'Month', 'Quarter', 'Year']);
        expect(options.COMPARES).toEqual(['Off', 'PreviousPeriod', 'PreviousYear']);
        expect(options.DATE_BASES).toEqual(['Posted', 'Tax']);
        expect(options.TOP_N.map((t) => [t.value, t.label, t.n])).toEqual([
            ['all', 'All', undefined], ['10', 'Top 10', 10], ['20', 'Top 20', 20], ['50', 'Top 50', 50],
        ]);
        expect(options.TRANSACTION_SORTS).toEqual([
            'Date:desc', 'Date:asc', 'Amount:desc', 'Amount:asc', 'Payee:asc', 'Payee:desc',
        ]);
    });

    it('has a word for every choice that is not its own value', () => {
        expect(options.COMPARES.every((c) => labels.COMPARE_LABELS[c] !== undefined)).toBe(true);
        expect(options.DATE_BASES.every((d) => labels.DATE_BASIS_LABELS[d] !== undefined)).toBe(true);
        expect(options.TRANSACTION_SORTS.every((s) => labels.TRANSACTION_SORT_LABELS[s] !== undefined)).toBe(true);
        expect(labels.COMPARE_OFF).toBe(options.COMPARES[0]);
        expect(labels.VIEW_OPTIONS.map((o) => o.label)).toEqual(['Table', 'Chart']);
        expect(labels.STACK_OPTIONS.map((o) => o.label)).toEqual(['Stacked', 'Grouped']);
    });
});
