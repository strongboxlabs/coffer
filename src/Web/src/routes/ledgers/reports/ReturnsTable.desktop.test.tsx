import { describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import { render } from '@testing-library/react';

import type { ReturnsBenchmark, ReturnsSeries } from '@/types/report';

import { ReportScrollerProvider } from './phone/reportScroller';
import { ReturnsTable } from './ReturnsTable';
import { GAPPED, LEDGER_SERIES, STEADY } from './returnsTestFixtures';

/**
 * The Returns table without `touch` is the desktop's drawing and stays what it was (ADR-0135 D2): the
 * phone's windowed drawing shares its row cells and its header, so the desktop markup is held here to the
 * hash of the markup it drew before they were shared. Every name and figure is invented.
 *
 * A hash and not a copy of the markup: a changed class, a moved cell or a lost attribute changes it, and the
 * markup is 70 KB. A mismatch is a change to the desktop drawing, which this work does not make.
 */

const BENCH: ReturnsBenchmark = { symbol: 'FUND-A', name: 'Fund A', currencyCode: 'USD', unavailableReason: null };

/** The same series with a benchmark figure at every valued period end. */
const benched = (s: ReturnsSeries): ReturnsSeries => ({
    ...s, points: s.points.map((p) => (p.index === null ? p : { ...p, benchmark: 101.5 })),
});

async function sha256(text: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

const SHAPES: { name: string; draw: () => ReactElement; hash: string }[] = [
    {
        name: 'three series, a range of dates',
        draw: () => <ReturnsTable series={[LEDGER_SERIES, GAPPED, STEADY]} sinceInception={false} scrollClassName="overflow-auto" />,
        hash: '5d117c9cee0deeaf3f210f5217655112507c9bd317326cca5ac98164caf4d718',
    },
    {
        name: 'three series, since inception',
        draw: () => <ReturnsTable series={[LEDGER_SERIES, GAPPED, STEADY]} sinceInception scrollClassName="overflow-auto" />,
        hash: '53b4ce73ea79c4ff21d35f41f2f67c8bf1a8dfc6a717e7087a1249776c9a972a',
    },
    {
        name: 'one series with a benchmark column',
        draw: () => <ReturnsTable series={[benched(GAPPED)]} benchmark={BENCH} sinceInception scrollClassName="overflow-auto" />,
        hash: 'd14b973c62c3e620d03e55cfd9fd95bc359a6a151c26f5cf0af9217316102bff',
    },
    {
        name: 'two series with a benchmark column',
        draw: () => <ReturnsTable series={[benched(LEDGER_SERIES), benched(GAPPED)]} benchmark={BENCH} sinceInception={false} scrollClassName="overflow-auto" />,
        hash: 'e51646cb11a1e6ce4ccd864801e1afa3b618469785ae5463257f497ecdb79f9c',
    },
];

describe('ReturnsTable without touch', () => {
    it.each(SHAPES)('draws the desktop markup it always drew: $name', async ({ draw, hash }) => {
        const view = render(draw());
        // Anchored on the drawn table, so the hash is of a table and not of an empty container.
        expect(view.container.querySelectorAll('tbody tr').length).toBeGreaterThanOrEqual(6);
        expect(await sha256(view.container.innerHTML)).toBe(hash);
    });

    it('draws no windowed table, whatever scroller a frame offers', () => {
        const view = render(
            <ReportScrollerProvider value={document.body}>
                <ReturnsTable series={[LEDGER_SERIES, GAPPED]} sinceInception scrollClassName="overflow-auto" />
            </ReportScrollerProvider>,
        );
        expect(view.container.querySelector('[data-testid="table-virtuoso-mock"]')).toBeNull();
        expect(view.container.querySelectorAll('tbody')).toHaveLength(2);
    });
});
