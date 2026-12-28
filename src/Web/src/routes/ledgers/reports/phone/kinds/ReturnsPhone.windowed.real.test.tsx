import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

import type { ReturnsSeries } from '@/types/report';

import { ReturnsTable } from '../../ReturnsTable';
import { seriesOf } from '../../returnsTestFixtures';
import { ReportScrollerProvider } from '../reportScroller';

/**
 * The library itself, not the setup's stand-in that draws every row: a long Returns table on a phone is not
 * put in the DOM whole (ADR-0135 D2). jsdom has no layout, so the library draws only what it can measure (here,
 * none or one of the rows); the point held here is that the table hands the library its 700 rows to window and
 * does not draw them itself. Where the window follows the scroll position is held with a stand-in in
 * `ReturnsPhone.windowed.test.tsx`.
 */

vi.mock('react-virtuoso', async () => vi.importActual('react-virtuoso'));

const base = seriesOf('ledger', null, null, 'USD', [{ index: 100, gain: 0 }]);
const LONG: ReturnsSeries = {
    ...base,
    points: Array.from({ length: 700 }, (_, i) => ({
        ...base.points[0]!,
        periodEnd: `${new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10)}T00:00:00Z`,
    })),
};

function Frame() {
    const [scroller, setScroller] = useState<HTMLElement | null>(null);
    return (
        <div ref={setScroller} style={{ height: 600, overflow: 'auto' }}>
            <ReportScrollerProvider value={scroller}>
                <ReturnsTable series={[LONG]} sinceInception touch scrollClassName="" label="Returns" />
            </ReportScrollerProvider>
        </div>
    );
}

describe('the Returns table over the real library', () => {
    it('hands the 700 period ends to the library and draws its header, not the rows', () => {
        const view = render(<Frame />);

        // Anchored on what is drawn: the library's own scroller around the table, and the held header.
        expect(view.container.querySelector('[data-virtuoso-scroller]')).not.toBeNull();
        expect(view.container.querySelector('thead th')).not.toBeNull();
        expect(view.container.querySelectorAll('tbody tr').length).toBeLessThan(50);
    });
});
