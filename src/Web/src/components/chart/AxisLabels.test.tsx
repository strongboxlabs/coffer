import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { AxisLabels } from './ChartFrame';

// jsdom applies no container query, so the thinning is read off the classes and
// grid placement that do it (axisLabels.test.ts has the rule itself).
describe('AxisLabels over sparse labels', () => {
    const labels = Array.from({ length: 375 }, (_, i) => (i % 12 === 0 ? String(1990 + i / 12) : ''));

    it('gives each year one cell over its columns, that year\'s label thinned by years', () => {
        const { container } = render(<AxisLabels labels={labels} gutter />);
        const axis = container.querySelector<HTMLElement>('[data-axis-labels]')!;
        expect(axis.style.gridTemplateColumns).toBe('repeat(375, minmax(0px, 1fr))');
        const cells = [...axis.querySelectorAll<HTMLElement>('[data-axis-column]')];
        expect(cells).toHaveLength(32);
        expect(cells[1]!.style.gridColumn).toBe('13 / span 12');
        for (const cell of cells) expect(cell.className).toContain('@container/period');
        const label = (i: number) => cells[i]!.querySelector<HTMLElement>('[data-axis-label]')!;
        expect(label(1)).toHaveTextContent('1991');
        // The year after the first is thinned as the next label (spacing 1), not the 12th: a
        // year's cell is twelve columns wide, so its threshold is a year's text over ONE cell.
        expect(label(1).className).toContain('@max-[5ch]/period:hidden');
        expect(label(2).className).toContain('@max-[2.5ch]/period:hidden');
        expect(label(4).className).toContain('@max-[1.25ch]/period:hidden');
        expect(label(0).className).not.toMatch(/\/period:/);
    });

    it('leaves a dense list one cell per column', () => {
        const { container } = render(<AxisLabels labels={['2026-01', '2026-02', '2026-03']} />);
        const cells = [...container.querySelectorAll<HTMLElement>('[data-axis-column]')];
        expect(cells).toHaveLength(3);
        for (const cell of cells) expect(cell.style.gridColumn).toBe('');
    });
});
