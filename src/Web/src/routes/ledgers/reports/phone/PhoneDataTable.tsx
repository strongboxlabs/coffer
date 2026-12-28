import { createContext, useContext, useState, type ReactNode } from 'react';

import { useSidewaysReach } from '../../register/investment/phone/useSidewaysReach';

/** Set inside a `PhoneDataTable`, so one drawn within another does not make a second scroller. */
const InsideScroller = createContext(false);

/**
 * A report's desktop table, drawn for a phone (ADR-0135 D2): the table keeps its columns, their
 * order, its sort headers, its total row and its notes, and sits in a card that scrolls sideways
 * when the columns are wider than the screen, with its first column and its header row held
 * (the tables' own sticky cells; they are sticky both ways already) while the figures pass under.
 * Modelled on the investment editor's lot card (`LotCard`).
 *
 * A fade at the right edge says there is more to the right until the table is scrolled to its end,
 * and a thin bar under the table shows which part of the whole is in view (`useSidewaysReach`). A
 * table that fits draws no fade, no bar, and is no scroller: it is not a Tab stop and it names no
 * region. One that overflows is a named region that takes a Tab stop, so it can be read and scrolled
 * from a keyboard.
 *
 * Put the table alone in it: anything else inside (a table's notes) would scroll sideways with it.
 * `touch` tables (`ReportTable`, the investment tables) put themselves in one, so a page passes
 * `touch` and does not wrap them. A `PhoneDataTable` inside another draws only its children, so
 * wrapping one a second time is harmless. `watch` is whatever changes what the table holds, so the
 * reach is taken again; `label` names the scroll region.
 */
export function PhoneDataTable({ label, watch, children }: {
    label: string;
    watch?: unknown;
    children: ReactNode;
}) {
    const nested = useContext(InsideScroller);
    const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
    const reach = useSidewaysReach(scroller, watch);

    if (nested) return <>{children}</>;

    const overflowing = reach.span < 1;
    return (
        <InsideScroller.Provider value>
            <div className="overflow-hidden rounded border border-border bg-surface">
                <div className="relative">
                    <div
                        ref={setScroller}
                        role={overflowing ? 'region' : undefined}
                        tabIndex={overflowing ? 0 : undefined}
                        aria-label={overflowing ? label : undefined}
                        className="scrollbar-themed overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
                    >
                        {children}
                    </div>
                    {reach.more ? (
                        <div
                            aria-hidden
                            data-testid="phone-data-table-fade"
                            className="pointer-events-none absolute inset-y-0 right-0 w-fixed-36px bg-linear-to-r from-transparent to-surface"
                        />
                    ) : null}
                </div>
                {overflowing ? (
                    <div aria-hidden className="relative h-fixed-2px bg-border" data-testid="phone-data-table-position">
                        <div
                            className="absolute inset-y-0 rounded bg-text-subtle"
                            style={{ left: `${reach.start * 100}%`, width: `${reach.span * 100}%` }}
                        />
                    </div>
                ) : null}
            </div>
        </InsideScroller.Provider>
    );
}

/**
 * What a report table wraps itself in: its `PhoneDataTable` when it is drawn for a phone (`touch`), and
 * nothing at all otherwise, so a table's desktop markup is its own, byte for byte.
 */
export function TouchFrame({ touch, label, watch, children }: {
    touch: boolean;
    label: string;
    watch?: unknown;
    children: ReactNode;
}) {
    return touch ? <PhoneDataTable label={label} watch={watch}>{children}</PhoneDataTable> : <>{children}</>;
}
