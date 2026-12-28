import type { ReturnsResult } from '@/lib/types/portfolio';

import { returnsSummaryCells } from './returnsSummaryCells';
import { SummaryStrip } from './SummaryStrip';

/**
 * The summary of the Returns report's range (ADR-0118 D10) as the desktop's one-row strip: the cells
 * `returnsSummaryCells` builds, drawn as a `SummaryStrip`. The phone draws the same cells as a stat grid.
 */
export function ReturnsSummary({ summary, sinceInception }: { summary: ReturnsResult; sinceInception: boolean }) {
    return <SummaryStrip label="Summary of the range" cells={returnsSummaryCells(summary, sinceInception)} />;
}
