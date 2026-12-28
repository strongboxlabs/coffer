import type { HoldingsPerformanceResult } from '@/types/report';

import { SummaryStrip } from '../SummaryStrip';
import { holdingsPerformanceSummaryCells } from './holdingsPerformanceSummaryCells';

/**
 * The summary of the Holdings performance range as the desktop's one-row strip: the cells
 * `holdingsPerformanceSummaryCells` builds, drawn as a `SummaryStrip`. The phone draws the same cells as a stat grid.
 */
export function HoldingsPerformanceSummary({ result }: { result: HoldingsPerformanceResult }) {
    return <SummaryStrip label="Summary of the range" cells={holdingsPerformanceSummaryCells(result)} />;
}
