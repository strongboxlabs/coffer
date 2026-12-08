import { useId, type KeyboardEvent } from 'react';

import { cn } from '@/lib/cn';

/**
 * The marks a chart draws, as components over pre-scaled points.
 *
 * Every one takes POSITIONS, not data. Scaling happens in `scale.ts` and
 * nothing here knows what a value means — which keeps the geometry assertable
 * on its own and stops a series quietly re-deriving a domain the axis already
 * chose.
 *
 * Colour arrives as a class, never as a prop with a hex in it, so both themes
 * follow the tokens and the contrast audit can see every mark (ADR-0104 D6).
 */

export interface Point {
    x: number;
    y: number;
}

/** One decimal is plenty at these sizes, and it keeps the DOM readable. */
const fmt = (n: number) => n.toFixed(1);

export const pointsAttr = (points: readonly Point[]): string =>
    points.map((p) => `${fmt(p.x)},${fmt(p.y)}`).join(' ');

/**
 * A line through the points. Nothing is drawn for fewer than two, because a
 * one-point polyline is invisible anyway and rendering it would leave an empty
 * element for a test to find and believe in.
 */
export function Line({
    points, className, dashed = false, width = 2, nonScaling = false,
}: {
    points: readonly Point[];
    /** Stroke colour as a theme class, e.g. `stroke-accent`. */
    className: string;
    dashed?: boolean;
    width?: number;
    /**
     * Stroke in screen pixels, not viewBox units. The kit's viewBox is stretched
     * unevenly to the box (`preserveAspectRatio="none"`), which stretches a dash with
     * it, so a dash meant to read the same at every width sets this; `width` and the
     * dash are then in CSS pixels.
     */
    nonScaling?: boolean;
}) {
    if (points.length < 2) return null;
    return (
        <polyline
            points={pointsAttr(points)}
            className={cn('fill-none', className)}
            strokeWidth={width}
            // Round caps on a SOLID line soften its ends and its corners.
            // On a dashed one they would round every dash, lengthening each
            // and closing the gaps — a different texture, not a nicety. The
            // dash is carrying a meaning here ("projected, not measured"), so
            // it keeps the butt cap it has always had.
            strokeLinecap={dashed ? 'butt' : 'round'}
            strokeLinejoin="round"
            {...(dashed ? { strokeDasharray: '4 4' } : {})}
            {...(nonScaling ? { vectorEffect: 'non-scaling-stroke' } : {})}
        />
    );
}

/**
 * The region between two edges — a band of expected values, or a filled area
 * between a series and its baseline.
 *
 * One closed polygon, out along `upper` and back along `lower`, which is what
 * makes it a single fill rather than two strokes with a gap between them.
 */
export function Band({
    upper, lower, className,
}: {
    upper: readonly Point[];
    lower: readonly Point[];
    /** Fill colour as a theme class, e.g. `fill-surface-hover/40`. */
    className: string;
}) {
    if (upper.length === 0 || lower.length === 0) return null;
    return (
        <polygon
            points={pointsAttr([...upper, ...[...lower].reverse()])}
            className={className}
        />
    );
}

/**
 * A filled area between a series and a baseline — `Band` with the flat edge
 * supplied for you, which is the net-worth and debt-paydown shape.
 */
export function Area({
    points, baselineY, className,
}: {
    points: readonly Point[];
    /** Pixel y of the baseline, normally the zero line rather than the floor. */
    baselineY: number;
    className: string;
}) {
    if (points.length < 2) return null;
    const flat = points.map((p) => ({ x: p.x, y: baselineY }));
    return <Band upper={points} lower={flat} className={className} />;
}

/**
 * What makes a bar a control: a figure a reader can open (a report's segment).
 *
 * The bar is then a button named by `label`, a stop for the keyboard at
 * `tabIndex` (a chart gives one bar 0 and moves focus among the rest itself), and
 * Enter or Space selects it as a click does. It is outlined in the accent while
 * the pointer is over it, while it has focus, and while it is `selected`. The
 * outline is a stroke that keeps its pixel width whatever the viewBox's stretch.
 */
export interface BarControl {
    label: string;
    onSelect: () => void;
    tabIndex: 0 | -1;
    selected: boolean;
    /** Focus on the bar (true) and off it (false), as `onHover` is for the pointer. */
    onFocusChange: (focused: boolean) => void;
    /** Every other key, for a chart that moves focus between its bars. */
    onKeyDown: (e: KeyboardEvent<SVGRectElement>) => void;
    /** Written to `data-segment`, which is how a chart finds a bar to move focus to. */
    segment: string;
}

/**
 * One rectangle, given its baseline and its value position.
 *
 * Takes both rather than a height, so a NEGATIVE bar is drawn by the same code
 * as a positive one — it hangs below the baseline instead of being a rectangle
 * with a negative height, which renders as nothing at all and is the classic
 * way a refund disappears from a chart.
 *
 * Without `control` a bar is a mark and nothing else. With one it is a button
 * (BarControl), and its `title` is left out: the control's label names it, and a
 * chart that offers a figure draws its own hint beside it, which a browser's
 * tooltip would only cover.
 */
export function Bar({
    x, width, baselineY, valueY, className, hatched = false, title, onHover, control,
}: {
    x: number;
    width: number;
    baselineY: number;
    valueY: number;
    /** Fill colour as a theme class, e.g. `fill-accent`. */
    className: string;
    /**
     * Striped rather than solid: a figure still in progress — the month to date,
     * today's net worth beside month-ends. The stripes are VERTICAL because the
     * frame stretches its viewBox unevenly, which would shear a diagonal hatch
     * into a different angle at every width.
     */
    hatched?: boolean;
    /**
     * What the bar is, as the browser's tooltip: for a chart whose colours
     * repeat, the one way to tell two same-looking segments apart.
     */
    title?: string;
    /** Pointer over the bar (true) and off it (false). */
    onHover?: (over: boolean) => void;
    /** Makes the bar a control (BarControl). Absent, it is a mark only. */
    control?: BarControl;
}) {
    // A pattern id unique per bar; useId's punctuation is not safe inside url(#…).
    const patternId = `hatch${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
    const top = Math.min(baselineY, valueY);
    const height = Math.abs(valueY - baselineY);
    const box = {
        x: fmt(x),
        y: fmt(top),
        width: fmt(Math.max(width, 0)),
        // A zero-value bar still gets a hairline, so a category that
        // netted to nothing is visibly present rather than absent.
        height: fmt(Math.max(height, 1)),
    };
    const hover = onHover ? { onMouseEnter: () => onHover(true), onMouseLeave: () => onHover(false) } : {};
    // The control's half, on the rect a pointer meets: the solid bar, or the
    // stripes over a hatched one.
    const asControl = (fill: string) => (control ? {
        role: 'button',
        tabIndex: control.tabIndex,
        'aria-label': control.label,
        'data-segment': control.segment,
        strokeWidth: 2,
        vectorEffect: 'non-scaling-stroke' as const,
        className: cn(
            fill,
            'cursor-pointer focus:outline-none hover:stroke-accent focus-visible:stroke-accent',
            control.selected && 'stroke-accent',
        ),
        onClick: control.onSelect,
        onKeyDown: (e: KeyboardEvent<SVGRectElement>) => {
            if (e.key === 'Enter' || e.key === ' ') {
                // A button acts on both, and Space would otherwise scroll the page.
                e.preventDefault();
                control.onSelect();
            } else {
                control.onKeyDown(e);
            }
        },
        onFocus: () => control.onFocusChange(true),
        onBlur: () => control.onFocusChange(false),
    } : { className: fill });
    if (!hatched) {
        return (
            <rect {...box} {...hover} {...asControl(className)}>
                {title && !control ? <title>{title}</title> : null}
            </rect>
        );
    }
    return (
        <g data-hatched="true">
            <defs>
                <pattern id={patternId} patternUnits="userSpaceOnUse" width={6} height={10}>
                    <rect x={0} y={0} width={3} height={10} className={className} />
                </pattern>
            </defs>
            {/* A faint fill under the stripes keeps the bar's extent readable. */}
            <rect {...box} className={cn(className, 'opacity-30')} />
            <rect {...box} fill={`url(#${patternId})`} {...(control ? asControl('') : {})} />
        </g>
    );
}

/**
 * An annular segment — the arc both a donut slice and a gauge are made of.
 *
 * Angles are in turns clockwise from twelve o'clock (0 = top, a quarter = right),
 * because every caller here thinks in fractions of a whole and nobody has to
 * remember which way SVG's radians run.
 */
export function Arc({
    cx, cy, outerRadius, innerRadius, startTurn, endTurn, className,
}: {
    cx: number;
    cy: number;
    outerRadius: number;
    innerRadius: number;
    startTurn: number;
    endTurn: number;
    /** Fill colour as a theme class. */
    className: string;
}) {
    const sweep = endTurn - startTurn;
    if (sweep <= 0) return null;

    // A full turn cannot be expressed as one arc: start and end land on the
    // same point and the renderer draws nothing. Two halves, as a ring.
    if (sweep >= 1) {
        return (
            <>
                <Arc {...{ cx, cy, outerRadius, innerRadius, className }}
                    startTurn={0} endTurn={0.5} />
                <Arc {...{ cx, cy, outerRadius, innerRadius, className }}
                    startTurn={0.5} endTurn={1} />
            </>
        );
    }

    const at = (turn: number, r: number) => {
        const a = (turn - 0.25) * 2 * Math.PI;   // 0 turns = twelve o'clock
        return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
    };
    const large = sweep > 0.5 ? 1 : 0;
    const o0 = at(startTurn, outerRadius);
    const o1 = at(endTurn, outerRadius);
    const i1 = at(endTurn, innerRadius);
    const i0 = at(startTurn, innerRadius);

    const d = [
        `M ${fmt(o0.x)} ${fmt(o0.y)}`,
        `A ${fmt(outerRadius)} ${fmt(outerRadius)} 0 ${large} 1 ${fmt(o1.x)} ${fmt(o1.y)}`,
        `L ${fmt(i1.x)} ${fmt(i1.y)}`,
        `A ${fmt(innerRadius)} ${fmt(innerRadius)} 0 ${large} 0 ${fmt(i0.x)} ${fmt(i0.y)}`,
        'Z',
    ].join(' ');

    return <path d={d} className={className} />;
}
