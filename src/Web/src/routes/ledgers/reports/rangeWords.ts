import type { ReportSpec } from '@/types/report';

import { describeRange } from './RangePicker';

/**
 * A report's range as it reads inside a sentence (a describer, a tile's title):
 * "last 12 months", "year to date". Only its first letter is lowered, which is the
 * only capital a preset's name has, so a period's own label keeps its case
 * ("2026-Q3", never "2026-q3").
 */
export function rangeInSentence(spec: ReportSpec): string {
    const words = describeRange(spec);
    return words.charAt(0).toLowerCase() + words.slice(1);
}
