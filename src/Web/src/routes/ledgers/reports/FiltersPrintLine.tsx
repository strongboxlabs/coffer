import type { ReportSpec } from '@/types/report';

import { filterChips, type SpecNames } from './reportFilters';

/**
 * The report's filters as one line on paper (ADR-0117 D8). On screen the
 * chips under the controls say them, and the controls do not print, so a printout
 * would otherwise lose the filters the describer only names in passing. Nothing
 * when no filter is on; never shown on screen (data-print="only", index.css).
 */
export function FiltersPrintLine({ spec, names }: { spec: ReportSpec; names: SpecNames }) {
    const chips = filterChips(spec, names);
    if (chips.length === 0) return null;
    return (
        <p data-print="only" className="text-xs text-text-muted">
            Filters: {chips.map((c) => c.label).join(' · ')}
        </p>
    );
}
