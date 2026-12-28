import type { SegmentedOption } from '@/components/ui/SegmentedControl';
import type { ReportViewMode, ReturnsShow } from '@/types/report';

/**
 * The option lists the investment reports' controls share, so a desktop control and its
 * phone sheet read one copy and no list is declared twice.
 */

/**
 * The periods Returns and Holdings performance offer, in the order their Period control
 * lists them. No day: a point of either is a month, quarter or year end.
 */
export const PERFORMANCE_INTERVALS = ['Month', 'Quarter', 'Year'] as const;

/** The Returns report's view choices, in the order the control lists them. */
export const RETURNS_VIEW_OPTIONS: readonly SegmentedOption<ReportViewMode>[] = [
    { value: 'chart', label: 'Chart' },
    { value: 'table', label: 'Table' },
];

/** The measures the Returns chart shows, in the order the control lists them. */
export const RETURNS_SHOW_OPTIONS: readonly SegmentedOption<ReturnsShow>[] = [
    { value: 'index', label: 'Index' },
    { value: 'gain', label: 'Gain' },
];
