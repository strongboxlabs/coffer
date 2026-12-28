import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';

import { HoldingsPerformanceChart } from './HoldingsPerformanceChart';
import { holdingsResult } from './holdingsPerformanceTestFixtures';

// The chart's box. Its figures are the server's and are tested through the report; here only
// what keeps the plot from collapsing in a column that has to share its height. Every name and
// figure is invented.

afterEach(cleanup);

const draw = (fit?: boolean) => render(
    <HoldingsPerformanceChart result={holdingsResult()} ticked={[]} lit={null} onLit={() => undefined} fit={fit} />,
).container.querySelector('figure')!;

describe('the chart\'s figure', () => {
    it('keeps its own height when it is not fitted, and is never squeezed by its neighbours', () => {
        const figure = draw();
        expect(figure).toHaveClass('shrink-0');
        expect(figure).not.toHaveClass('h-full');
        expect(figure.querySelector('.h-fixed-384px')).not.toBeNull();
    });

    it('fills the box it is given when fitted, with a floor under the plot', () => {
        const figure = draw(true);
        expect(figure).toHaveClass('h-full');
        expect(figure).not.toHaveClass('shrink-0');
        expect(figure.querySelector('.min-h-fixed-64px')).not.toBeNull();
    });
});
