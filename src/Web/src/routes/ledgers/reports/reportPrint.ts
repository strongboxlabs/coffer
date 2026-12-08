import { useEffect } from 'react';

/**
 * A report on paper (ADR-0117 D8): what index.css cannot do alone, done while the
 * browser prints and undone when it is finished.
 *
 * THE LIGHT THEME. Paper is white and the browser drops the page's backgrounds, so a
 * dark theme's pale ink prints pale on white. While printing, the page wears the light
 * theme (its own block in index.css, the accent direction kept), whatever the screen
 * wears; the screen's comes back after. The page behind the print dialog shows it
 * meanwhile: a stylesheet cannot do this without a second copy of every light token.
 *
 * EVERY TABLE ON THE PAGE'S WIDTH. A report prints on a landscape page of its own
 * (index.css, `@page report`), and a table wider than that page (twelve months and a
 * comparison) would be cut at its edge. So each table of the report is measured at
 * the least width it lays out at on paper, and zoomed by what the page has room for
 * (`--print-fit`, which index.css applies on paper only). The page is US Letter's,
 * the narrower of the two common papers, so a table fits on A4 too; a paper narrower
 * than both can still cut it.
 *
 * MEASURED BY THE PAPER'S RULES. The browser lays the page out for paper only after
 * `beforeprint`, so the tables are measured under the screen's rules, where a long memo
 * or category path cut short stays on one line and widens its column, and the drill
 * panel's columns are fixed. While they are measured the region carries
 * `data-print-measure`, which index.css lays out by the paper's rules for a table's
 * width (each the twin of a print rule). The mark is set and removed in one task, so
 * nothing is painted with it, and every scroller the measuring moved is put back.
 */

/** The report page's margin, index.css's `@page report` (mm). */
const PAGE_MARGIN_MM = 10;
/** US Letter's long side (in): the width of its landscape page. */
const LETTER_LONG_SIDE_IN = 11;
/** CSS pixels per inch, and per millimetre. */
const PX_PER_IN = 96;
const PX_PER_MM = PX_PER_IN / 25.4;

/** The width inside the report page's margins on landscape US Letter, in CSS pixels. */
const PRINT_PAGE_WIDTH_PX = LETTER_LONG_SIDE_IN * PX_PER_IN - 2 * PAGE_MARGIN_MM * PX_PER_MM;

/** The theme every report prints in. */
const PRINT_THEME = 'light';

/** Marks a report region while its tables are measured: index.css lays it out by the paper's rules. */
const MEASURE_MARK = 'data-print-measure';

/** Puts the light theme on the page; the returned function puts the screen's back. */
function wearPrintTheme(): () => void {
    const root = document.documentElement;
    const screenTheme = root.getAttribute('data-theme');
    if (screenTheme === null || screenTheme === PRINT_THEME) return () => {};
    root.setAttribute('data-theme', PRINT_THEME);
    return () => root.setAttribute('data-theme', screenTheme);
}

const px = (value: string): number => {
    const n = Number.parseFloat(value);
    return Number.isFinite(n) ? n : 0;
};

/**
 * Where every scrolled box holding one of `tables` is scrolled to; the returned
 * function scrolls each back. Laid out by the paper's rules a table can be narrower or
 * shorter, and the browser pulls a scroller's offset back inside what it then holds.
 */
function keepScrolled(tables: readonly HTMLElement[]): () => void {
    const kept = new Map<HTMLElement, readonly [number, number]>();
    for (const table of tables) {
        for (let box = table.parentElement; box !== null; box = box.parentElement) {
            if (!kept.has(box) && (box.scrollLeft !== 0 || box.scrollTop !== 0)) {
                kept.set(box, [box.scrollLeft, box.scrollTop]);
            }
        }
    }
    return () => {
        for (const [box, [left, top]] of kept) {
            box.scrollLeft = left;
            box.scrollTop = top;
        }
    };
}

/**
 * Zooms each table of each printed report that is wider than the page to the page's
 * width, less the report's own padding; the returned function undoes it. A table that
 * fits is left as it is. The zoom is rounded down, so the table never ends a fraction
 * of a pixel past the edge.
 */
function fitTablesToPage(): () => void {
    const fitted: HTMLElement[] = [];
    const regions = [...document.querySelectorAll<HTMLElement>('[data-print="report"]')];
    const tables = regions.flatMap((region) => [...region.querySelectorAll<HTMLTableElement>('table')]);
    const scrollBack = keepScrolled(tables);
    for (const region of regions) region.setAttribute(MEASURE_MARK, '');
    try {
        for (const region of regions) {
            const style = getComputedStyle(region);
            const room = PRINT_PAGE_WIDTH_PX - px(style.paddingLeft) - px(style.paddingRight);
            for (const table of region.querySelectorAll<HTMLTableElement>('table')) {
                // Its least width on paper: what its columns need with nothing to fill.
                const width = table.style.width;
                table.style.width = 'min-content';
                const least = table.getBoundingClientRect().width;
                table.style.width = width;
                if (least <= room || room <= 0) continue;
                table.style.setProperty('--print-fit', String(Math.floor((room / least) * 1000) / 1000));
                fitted.push(table);
            }
        }
    } finally {
        for (const region of regions) region.removeAttribute(MEASURE_MARK);
        scrollBack();
    }
    return () => {
        for (const table of fitted) table.style.removeProperty('--print-fit');
    };
}

/**
 * While a report is on screen, a printout of it wears the light theme and fits its
 * tables to the page; both are undone once the print dialog closes.
 */
export function useReportPrint(): void {
    useEffect(() => {
        let undo: (() => void)[] = [];
        const restore = () => {
            for (const u of undo) u();
            undo = [];
        };
        const prepare = () => {
            restore();
            undo = [wearPrintTheme(), fitTablesToPage()];
        };
        window.addEventListener('beforeprint', prepare);
        window.addEventListener('afterprint', restore);
        return () => {
            window.removeEventListener('beforeprint', prepare);
            window.removeEventListener('afterprint', restore);
            restore();
        };
    }, []);
}
