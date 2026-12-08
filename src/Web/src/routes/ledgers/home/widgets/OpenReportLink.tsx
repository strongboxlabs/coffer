import { Link } from '@tanstack/react-router';

import { useHome } from '../homeContext';
import type { TileReport } from '../reportTiles';

/**
 * A report tile's one control: "Open report →", to the report as its tile shows it
 * (ADR-0104 D2). A tile is a fixed answer; the question is adjusted in Reports.
 */
export function OpenReportLink({ report }: { report: TileReport }) {
    const home = useHome();
    return (
        <Link
            to="/ledgers/$ledgerId/reports/view"
            params={{ ledgerId: home.ledgerId }}
            search={report.search}
            className="text-xs font-medium text-accent hover:underline"
        >
            Open report →
        </Link>
    );
}
