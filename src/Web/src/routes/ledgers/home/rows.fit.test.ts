import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
    BILLS_ROW_ACCOUNT,
    BILLS_ROW_AMOUNT,
    BILLS_ROW_BREAK,
    BILLS_ROW_INDENT,
    ENTRY_LEAD,
    RECENT_ROW_ACCOUNT,
    RECENT_ROW_AMOUNT,
    RECENT_ROW_BREAK,
    RECENT_ROW_CATEGORY,
    RECENT_ROW_INDENT,
    RECENT_ROW_PAYEE,
    REVIEW_ROW_ACCOUNT,
    REVIEW_ROW_AMOUNT,
    REVIEW_ROW_BREAK,
    REVIEW_ROW_CATEGORY,
    REVIEW_ROW_INDENT,
    REVIEW_ROW_PAYEE,
} from './rows';

// ADR-0134 F3: a To review or Recent transactions row drew its one-line form from the
// panel's `@xs` width (20rem = 320px), but the one-line form's columns are fixed widths (rows.ts)
// that need far more than that. A row whose columns do not fit does not overflow: the row is a
// wrapping flex line, so its account, category and amount dropped under the payee in whatever order
// the browser dealt them, a ragged layout at a 358px desktop panel. The one-line form now begins
// where the columns fit, each widget at its own step: Recent transactions' columns fit from a
// narrower panel than To review's, which also carries Review… and the row menu.
//
// This is arithmetic over the constants, not a render: each row's fixed columns, its padding and
// its gaps against the container width at which the one-line form begins. The payee is the one
// flexible column and adds no width here, so the fixed columns must fit with room to spare: every
// check is strict, because a row that needs exactly the container width leaves the payee none (Recent
// transactions' columns need exactly the `@lg/panel` width; a step that low would pass a non-strict
// check and draw a payee of no width).
//
// It guards the desktop's constants (rows.ts) and the two widgets' rows (ReviewWidget.tsx,
// RecentTransactionsWidget.tsx), so it lives beside them and the fix to the threshold.

/** The Tailwind container scale (rem, at 16px) the row classes name. */
const CONTAINER_PX: Record<string, number> = { xs: 320, sm: 384, md: 448, lg: 512, xl: 576, '2xl': 672, '3xl': 768 };

/** The container width a `@<size>/panel:` prefix begins at. */
function startOf(size: string): number {
    const px = CONTAINER_PX[size];
    if (px === undefined) throw new Error(`unknown container size ${size}`);
    return px;
}

/**
 * The `w-fixed-<n>px` width a class string gives its element in a container `containerPx` wide: the
 * widest step whose `@<size>/panel:` prefix has begun by then, or the unprefixed width.
 */
function widthAt(classes: string, containerPx: number): number {
    let best: { from: number; width: number } | null = null;
    for (const m of classes.matchAll(/(?:^|\s)(?:@([a-z0-9]+)\/panel:)?w-fixed-(\d+)px(?=\s|$)/g)) {
        const from = m[1] === undefined ? 0 : startOf(m[1]);
        if (from <= containerPx && (best === null || from >= best.from)) best = { from, width: Number(m[2]) };
    }
    if (best === null) throw new Error(`no fixed width in "${classes}" at ${containerPx}px`);
    return best.width;
}

/** The container width at which a class string's one-line form begins: its first `@<size>/panel:` prefix. */
function oneLineFrom(classes: string): number {
    const match = /@([a-z0-9]+)\/panel:/.exec(classes);
    if (match === null) throw new Error(`no container prefix in "${classes}"`);
    return startOf(match[1]!);
}

// The row (ReviewWidget ROW and RecentTransactionsWidget ROW): `px-4` padding, `gap-x-3` gaps.
const ROW_PADDING_X = 2 * 16;
const GAP_X = 12;

// What To review's row carries after the amount, on the same wrapping flex line (ReviewWidget.tsx:
// ROW_ACTIONS order-6, ROW_MENU order-7). Neither has a width class, so these are lower bounds:
// the "Review…" or "Open →" button is `px-1` (8px) around at least 33px of 12px medium text (six
// glyphs at 5.5px, the narrowest the face draws), and the kebab is `size-control-28px`. A lower
// bound keeps the test honest: a row that does not fit with them at their narrowest does not fit.
const ACTION_BUTTON_MIN_PX = 8 + 33;
const KEBAB_PX = 28;

/** What a one-line row needs: its items' widths, the row's padding and a gap between each pair. */
function needed(widths: readonly number[]): number {
    return widths.reduce((sum, w) => sum + w, 0) + ROW_PADDING_X + (widths.length - 1) * GAP_X;
}

const WEB = join(import.meta.dirname, '..', '..', '..', '..');
const appCss = readFileSync(join(WEB, 'src', 'index.css'), 'utf8');
const tailwindTheme = readFileSync(join(WEB, 'node_modules', 'tailwindcss', 'theme.css'), 'utf8');

describe('ADR-0134 F3: the container scale the arithmetic reads', () => {
    it('is Tailwind\'s own, which the app does not override', () => {
        for (const [size, px] of Object.entries(CONTAINER_PX)) {
            const rem = new RegExp(`--container-${size}:\\s*([\\d.]+)rem`).exec(tailwindTheme);
            expect(rem, `--container-${size} in tailwindcss/theme.css`).not.toBeNull();
            expect(Number(rem![1]) * 16, size).toBe(px);
        }
        expect(appCss).not.toMatch(/--container-/);
    });
});

describe('ADR-0134 F3: the one-line entry row fits where it begins', () => {
    // The payee is the flexible item and takes no width here, but it is an item: it has gaps.
    const withPayee = (widths: readonly number[]) => needed([0, ...widths]);

    describe('Recent transactions', () => {
        const startsAt = oneLineFrom(RECENT_ROW_ACCOUNT);

        it('begins at one container width, for every piece of the row that switches form', () => {
            for (const classes of [RECENT_ROW_PAYEE, RECENT_ROW_BREAK, RECENT_ROW_INDENT, RECENT_ROW_AMOUNT, RECENT_ROW_CATEGORY]) {
                expect(oneLineFrom(classes), classes).toBe(startsAt);
            }
        });

        it('draws its one-line form at a step its own columns fit', () => {
            const columns = [
                widthAt(ENTRY_LEAD, startsAt), widthAt(RECENT_ROW_ACCOUNT, startsAt),
                widthAt(RECENT_ROW_CATEGORY, startsAt), widthAt(RECENT_ROW_AMOUNT, startsAt),
            ];
            // Lead, account, payee (flexible, zero here), category, amount: five items, four gaps.
            const total = withPayee(columns);
            expect(total, `Recent transactions' one-line form needs ${total}px; it starts at ${startsAt}px`).toBeLessThan(startsAt);
        });

        it('widens the category where the widened row fits', () => {
            const widens = Math.max(...[...RECENT_ROW_CATEGORY.matchAll(/@([a-z0-9]+)\/panel:w-fixed-\d+px/g)].map((m) => startOf(m[1]!)));
            const columns = [
                widthAt(ENTRY_LEAD, widens), widthAt(RECENT_ROW_ACCOUNT, widens),
                widthAt(RECENT_ROW_CATEGORY, widens), widthAt(RECENT_ROW_AMOUNT, widens),
            ];
            expect(widens).toBeGreaterThan(startsAt);
            expect(widthAt(RECENT_ROW_CATEGORY, widens)).toBeGreaterThan(widthAt(RECENT_ROW_CATEGORY, startsAt));
            const total = withPayee(columns);
            expect(total, `the widened row needs ${total}px; the step starts at ${widens}px`).toBeLessThan(widens);
        });
    });

    describe('To review', () => {
        const startsAt = oneLineFrom(REVIEW_ROW_ACCOUNT);

        it('begins at one container width, for every piece of the row that switches form', () => {
            for (const classes of [REVIEW_ROW_PAYEE, REVIEW_ROW_BREAK, REVIEW_ROW_INDENT, REVIEW_ROW_AMOUNT, REVIEW_ROW_CATEGORY]) {
                expect(oneLineFrom(classes), classes).toBe(startsAt);
            }
        });

        it('draws its one-line form at a step its own columns fit, with Review… and the row menu on the line', () => {
            const columns = [
                widthAt(ENTRY_LEAD, startsAt), widthAt(REVIEW_ROW_ACCOUNT, startsAt),
                widthAt(REVIEW_ROW_CATEGORY, startsAt), widthAt(REVIEW_ROW_AMOUNT, startsAt),
                ACTION_BUTTON_MIN_PX, KEBAB_PX,
            ];
            // Lead, account, payee (zero), category, amount, Review…, menu: seven items, six gaps.
            const total = withPayee(columns);
            expect(total, `To review's one-line form needs at least ${total}px; it starts at ${startsAt}px`).toBeLessThan(startsAt);
        });
    });

    it('the two widgets no longer share one start: To review needs the wider panel', () => {
        expect(oneLineFrom(RECENT_ROW_ACCOUNT)).toBeLessThan(oneLineFrom(REVIEW_ROW_ACCOUNT));
    });
});

// ADR-0134 named change 10: Bills & income's row is a wrapping flex line too, and its one-line
// form began at @xs/panel (320px), where the date, the account, the amount, Post or skip… and the
// row menu cannot fit beside a payee: the payee shrank to a letter and the actions wrapped onto extra
// lines in whatever order the browser dealt them (the same defect ADR-0134 F3 fixed for the entry rows).
describe('ADR-0134 named change 10: the one-line Bills & income row fits where it begins', () => {
    // The row's items after the payee (BillsWidget.tsx): the date (the indent holds the same 48px
    // under it), the account up to its own cap, the amount, Post or skip… and the row menu. The
    // amount takes the entry rows' amount column (96px), the widest a figure of a dozen glyphs
    // draws; the button is `px-1` around at least 13 glyphs at 5.5px, as ACTION_BUTTON_MIN_PX is.
    const BILLS_ACTION_MIN_PX = 8 + 72;
    const startsAt = oneLineFrom(BILLS_ROW_ACCOUNT);
    const cap = /max-w-fixed-(\d+)px/.exec(BILLS_ROW_ACCOUNT);
    const withPayee = (widths: readonly number[]) => needed([0, ...widths]);

    it('begins at one container width, for every piece of the row that switches form', () => {
        for (const classes of [BILLS_ROW_AMOUNT, BILLS_ROW_BREAK, BILLS_ROW_INDENT]) {
            expect(oneLineFrom(classes), classes).toBe(startsAt);
        }
    });

    it('holds the date, the account at its cap, the amount, Post or skip… and the menu where it begins', () => {
        expect(cap, 'the account has a cap in the one-line form').not.toBeNull();
        const columns = [
            widthAt(BILLS_ROW_INDENT, 0), Number(cap![1]), widthAt(REVIEW_ROW_AMOUNT, startsAt + 1_000), BILLS_ACTION_MIN_PX, KEBAB_PX,
        ];
        // Date, payee (zero), account, amount, Post or skip…, menu: six items, five gaps.
        const total = withPayee(columns);
        expect(total, `Bills & income's one-line form needs at least ${total}px; it starts at ${startsAt}px`).toBeLessThan(startsAt);
    });

    it('does not begin at the 2xl step, which a 1280px desktop\'s main column (662px) never reaches', () => {
        expect(startsAt).toBeLessThan(startOf('2xl'));
    });
});

// ADR-0134 named change 11: below the one-line step To review's second line carries the indent, the
// account, the category cell, Review… and the row menu. The category cell is the one flexible item
// there (its chip truncates), so it takes a zero basis and the leftover width: with the chip's own
// width as its basis, a 358px panel (326px inside the row's padding) wrapped the menu onto a line of
// its own under four of five rows.
describe('ADR-0134 named change 11: To review\'s two-line form keeps its actions on the second line', () => {
    const INNER_358 = 358 - ROW_PADDING_X;
    // The widest chip a row of the preview drew (a two-segment path at 12px), the basis the cell had.
    const CHIP_CONTENT_PX = 93;
    // The account name's share: a name of about 14 glyphs at 12px.
    const ACCOUNT_MIN_PX = 100;
    const unprefixed = (classes: string) => classes.split(/\s+/).filter((c) => !c.includes(':'));

    it('gives the category cell a zero basis below the one-line step and its fixed width from it', () => {
        expect(unprefixed(REVIEW_ROW_CATEGORY)).toContain('flex-1');
        expect(REVIEW_ROW_CATEGORY).toContain('@2xl/panel:flex-none');
        expect(REVIEW_ROW_CATEGORY).toContain('@2xl/panel:w-fixed-128px');
    });

    it('fits the indent, an account, Review… and the menu with the category at its basis, in 326px', () => {
        const categoryBasis = unprefixed(REVIEW_ROW_CATEGORY).some((c) => c === 'flex-1' || c === 'basis-0') ? 0 : CHIP_CONTENT_PX;
        // Indent, account, category, Review…, menu: five items, four gaps.
        const fixed = widthAt(REVIEW_ROW_INDENT, 0) + categoryBasis + ACTION_BUTTON_MIN_PX + KEBAB_PX + 4 * GAP_X;
        expect(fixed + ACCOUNT_MIN_PX, `the second line needs ${fixed + ACCOUNT_MIN_PX}px with a ${ACCOUNT_MIN_PX}px account; ${INNER_358}px is there`)
            .toBeLessThanOrEqual(INNER_358);
    });
});
