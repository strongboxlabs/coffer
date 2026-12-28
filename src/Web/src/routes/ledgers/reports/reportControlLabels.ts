import type { SegmentedOption } from '@/components/ui/SegmentedControl';
import type { ReportChartStack, ReportDateBasis, ReportViewMode } from '@/types/report';

/**
 * The words and the small option lists that go with `reportControlOptions.ts`, so
 * the desktop's controls and the phone's sheets say the same thing in the same
 * words: one set of strings over shared hooks.
 */

/** Compare's "no comparison" choice, which the spec holds as an absent key. */
export const COMPARE_OFF = 'Off';

export const COMPARE_LABELS: Readonly<Record<string, string>> = {
    Off: 'Off',
    PreviousPeriod: 'Previous period',
    PreviousYear: 'Previous year',
};

export const DATE_BASIS_LABELS: Readonly<Record<ReportDateBasis, string>> = {
    Posted: 'Posted',
    Tax: 'Tax date',
};

export const TRANSACTION_SORT_LABELS: Readonly<Record<string, string>> = {
    'Date:desc': 'Date ↓',
    'Date:asc': 'Date ↑',
    'Amount:desc': 'Amount ↓',
    'Amount:asc': 'Amount ↑',
    'Payee:asc': 'Payee A–Z',
    'Payee:desc': 'Payee Z–A',
};

export const VIEW_OPTIONS: readonly SegmentedOption<ReportViewMode>[] = [
    { value: 'table', label: 'Table' },
    { value: 'chart', label: 'Chart' },
];

export const STACK_OPTIONS: readonly SegmentedOption<ReportChartStack>[] = [
    { value: 'stacked', label: 'Stacked' },
    { value: 'grouped', label: 'Grouped' },
];
