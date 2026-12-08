import { describe, expect, it } from 'vitest';

import { LABEL_SPACINGS, hideLabelBelow, hideLastBelow, labelLength, labelSpacings, sparseLabelCells } from './axisLabels';

/** The labels drawn when the columns call for spacing `k`. */
const drawnAt = (count: number, k: number) =>
    labelSpacings(count).flatMap((widest, i) => (widest >= k ? [i] : []));

describe('labelSpacings', () => {
    it('draws every label where they fit', () => {
        for (const count of [1, 2, 6, 13, 30]) {
            expect(drawnAt(count, 1)).toEqual(Array.from({ length: count }, (_, i) => i));
        }
    });

    it('thins to every second, fourth and so on, evenly spaced from the first, with the last drawn', () => {
        expect(drawnAt(13, 2)).toEqual([0, 2, 4, 6, 8, 12]);
        expect(drawnAt(13, 4)).toEqual([0, 4, 12]);
        expect(drawnAt(25, 4)).toEqual([0, 4, 8, 12, 16, 24]);
        expect(drawnAt(30, 4)).toEqual([0, 4, 8, 12, 16, 20, 29]);
    });

    it('keeps one and a half spacings clear before the last, which may sit at its column\'s end', () => {
        // Six months two apart: the fifth would sit beside the last, so it gives way.
        expect(drawnAt(6, 2)).toEqual([0, 2, 5]);
        for (const count of [2, 3, 5, 6, 7, 12, 13, 24, 30, 90, 365]) {
            for (const k of LABEL_SPACINGS) {
                const drawn = drawnAt(count, k);
                const last = count - 1;
                for (let j = 1; j < drawn.length; j++) {
                    const gap = drawn[j]! - drawn[j - 1]!;
                    // The first and the last alone are kept apart by the axis's width (hideLastBelow).
                    if (drawn[j] === last && drawn[j - 1] === 0) continue;
                    if (drawn[j] === last) expect(gap + 0.5, `${count} at ${k}`).toBeGreaterThanOrEqual(1.5 * k);
                    else expect(gap, `${count} at ${k}`).toBe(k);
                }
            }
        }
    });

    it('draws the first and the last at every spacing (the last while the axis has room, below)', () => {
        for (const count of [2, 6, 13, 365]) {
            for (const k of LABEL_SPACINGS) {
                expect(drawnAt(count, k)[0]).toBe(0);
                expect(drawnAt(count, k).at(-1)).toBe(count - 1);
            }
        }
        expect(drawnAt(6, 4)).toEqual([0, 5]);
        expect(labelSpacings(1)).toEqual([Infinity]);
    });
});

describe('hideLabelBelow', () => {
    it('hides a label below its text and a gap, over the widest spacing it is drawn at', () => {
        expect(hideLabelBelow(7, 1)).toBe('@max-[8ch]/period:hidden');
        expect(hideLabelBelow(7, 4)).toBe('@max-[2ch]/period:hidden');
        expect(hideLabelBelow(10, 2)).toBe('@max-[5.5ch]/period:hidden');
        expect(hideLabelBelow(4, 8)).toBe('@max-[0.625ch]/period:hidden');
        expect(hideLabelBelow(7, Infinity)).toBe('');
    });

    it('has a threshold for every spacing, each the length over the spacing', () => {
        for (const length of [4, 7, 10] as const) {
            for (const k of LABEL_SPACINGS) {
                const value = Number(/@max-\[([\d.]+)ch\]/.exec(hideLabelBelow(length, k))![1]);
                expect(value, `${length} at ${k}`).toBeCloseTo((length + 1) / k, 10);
            }
        }
    });
});

describe('hideLastBelow', () => {
    const value = (cls: string) => Number(/@max-\[([\d.]+)ch\]\/axis:hidden/.exec(cls)![1]);

    it('hides the last while the axis cannot hold it and the first apart', () => {
        expect(hideLastBelow(7, 2)).toBe('@max-[15.5ch]/axis:hidden');
        expect(hideLastBelow(7, 6)).toBe('@max-[13ch]/axis:hidden');
        expect(hideLastBelow(10, 30)).toBe('@max-[17ch]/axis:hidden');
        expect(hideLastBelow(4, 3)).toBe('@max-[8.5ch]/axis:hidden');
    });

    it('never lets the two meet: each threshold covers every count it is used for', () => {
        // With n columns the first and last clear each other once the axis is
        // n / (n - 0.5) times one and a half labels and a gap.
        for (const length of [4, 7, 10] as const) {
            for (let n = 2; n <= 400; n++) {
                const needed = ((1.5 * length + 1) * n) / (n - 0.5);
                expect(value(hideLastBelow(length, n)), `${length} over ${n}`).toBeGreaterThanOrEqual(needed - 1e-9);
            }
        }
    });
});

/** Year labels over `n` monthly columns, the first column being month `firstMonth` (0 = January): what axisLabelsFor makes. */
const yearLabels = (n: number, firstMonth = 0) =>
    Array.from({ length: n }, (_, i) => ((firstMonth + i) % 12 === 0 ? String(1990 + Math.floor((firstMonth + i) / 12)) : ''));

/** The ch a hide class needs its container to reach (`@max-[Xch]` hides below X). */
const thresholdCh = (cls: string) => (cls === '' ? 0 : Number(/@max-\[([\d.]+)ch\]\/period/.exec(cls)![1]));

/** The labels of a sparse axis drawn when each COLUMN is `columnCh` wide, as the browser would pick them. */
const drawnSparse = (labels: string[], columnCh: number) => {
    const sparse = sparseLabelCells(labels)!;
    const len = labelLength(labels);
    return sparse.cells.filter((c) => c.span * columnCh >= thresholdCh(hideLabelBelow(len, c.widest))).map((c) => c.index);
};

describe('sparse labels (a year at each January over monthly columns)', () => {
    it('the dense rule hid them: a year at every 12th column thins as the 12th label, and its column is too narrow', () => {
        // The cause, kept as a fact about labelSpacings: 375 columns, a label at 12, 24, ...
        const dense = labelSpacings(375);
        expect(dense[12]).toBe(4);
        expect(dense[24]).toBe(8);
        // At the page's width a column is about 0.6ch; a year at spacing 4 needs 1.25ch.
        expect(thresholdCh(hideLabelBelow(4, dense[12]!))).toBeGreaterThan(0.6);
    });

    it('is recognised only when blanks sit between two or more labels', () => {
        expect(sparseLabelCells(['2020', '2021', '2022'])).toBeNull();
        expect(sparseLabelCells(['2020', '', '', ''])).toBeNull();
        expect(sparseLabelCells(['', '', ''])).toBeNull();
        expect(sparseLabelCells(yearLabels(30))).not.toBeNull();
    });

    it('gives each label a cell from its column to the next label, the first from column 0', () => {
        const { cells } = sparseLabelCells(yearLabels(30, 5))!; // labels at 7 and 19
        expect(cells.map((c) => [c.index, c.start, c.span])).toEqual([[7, 0, 19], [19, 19, 11]]);
    });

    it('at the page width (375 months, ~0.6ch a column, 7ch a year) draws every year', () => {
        const labels = yearLabels(375);
        const years = labels.flatMap((l, i) => (l === '' ? [] : [i]));
        // Except a final year of one column (this one is January alone): its own cell
        // is too small for it, and it is not drawn rather than overlap the year before.
        expect(drawnSparse(labels, 0.6)).toEqual(years.slice(0, -1));
        expect(drawnSparse(yearLabels(372), 0.6)).toEqual(years.slice(0, -1));
    });

    it('at half that width draws every second year, evenly spaced from the first, none overlapping', () => {
        const labels = yearLabels(375);
        const drawn = drawnSparse(labels, 0.3);
        expect(drawn.length).toBeGreaterThanOrEqual(14);
        expect(drawn.length).toBeLessThanOrEqual(17);
        const gaps = drawn.slice(1, -1).map((d, j) => d - drawn[j]!);
        expect(new Set(gaps).size).toBe(1);
        expect(gaps[0]).toBe(24);
        for (let j = 1; j < drawn.length; j++) expect((drawn[j]! - drawn[j - 1]!) * 0.3).toBeGreaterThanOrEqual(5 - 1e-9);
        expect(drawn[0]).toBe(0);
    });

    it('draws every year while each year has room, and never overlaps at any width', () => {
        const labels = yearLabels(36);
        const years = labels.flatMap((l, i) => (l === '' ? [] : [i]));
        expect(drawnSparse(labels, 2)).toEqual(years); // 24ch a year
        for (const columnCh of [0.05, 0.1, 0.2, 0.3, 0.45, 0.6, 1, 2]) {
            const drawn = drawnSparse(labels, columnCh);
            // The last year's cell is a full one, so it is the plot-edge last label: kept
            // clear of the first by the axis's width (hideLastBelow), not by its cell.
            const inner = drawn.slice(0, -1);
            for (let j = 1; j < inner.length; j++) {
                // Centres sit at least a label and a gap apart.
                expect((inner[j]! - inner[j - 1]!) * columnCh, `${columnCh}ch`).toBeGreaterThanOrEqual(5 - 1e-9);
            }
        }
    });

    it('treats a part final year as an ordinary label that must fit its own cell, not as the plot-edge last', () => {
        const part = sparseLabelCells(yearLabels(25))!; // Jan of year 3 is the last column
        const lastCell = part.cells.at(-1)!;
        expect(lastCell.span).toBe(1);
        expect(lastCell.edgeLast).toBe(false);
        expect(lastCell.widest).toBe(1);
        const whole = sparseLabelCells(yearLabels(48))!; // a full last year
        expect(whole.cells.at(-1)!.edgeLast).toBe(true);
        expect(whole.cells.at(-1)!.widest).toBe(Infinity);
    });

    it('leaves dense lists as they were', () => {
        expect(labelSpacings(13)).toEqual([Infinity, 1, 2, 1, 4, 1, 2, 1, 2, 1, 1, 1, Infinity]);
    });
});

describe('labelLength', () => {
    it('rounds the longest label up to a year, a month or quarter, or a day', () => {
        expect(labelLength(['2025', '2026'])).toBe(4);
        expect(labelLength(['2026-01', '2026-02'])).toBe(7);
        expect(labelLength(['2026-Q1', '2026-Q2'])).toBe(7);
        expect(labelLength(['2026-01-31', '2026-02-01'])).toBe(10);
    });
});
