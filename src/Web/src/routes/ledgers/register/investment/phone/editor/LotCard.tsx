import { useState } from 'react';

import { CAPTION_CASE_CLASS } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';

import { sharesTakenParts, type FifoPreview } from '../../../../investment-edit/fields/useFifoPreview';
import { useSidewaysReach } from '../useSidewaysReach';

/** The box every state of the card sits in, the full width of the form. */
const BOX = 'min-w-0 rounded border border-border bg-surface text-[0.8125rem]';
/** Frozen first column: the Acquired date stays while the figures scroll under it. */
const STICKY_FIRST = 'sticky left-0 z-10 bg-surface';

/**
 * The lots a Sell, SellXfr or Transfer shares save will close or move, oldest first, and the
 * basis closed or carried, as a card under the fields. Every state and sentence is the hook's
 * (`useFifoPreview`), the desktop popover's own; this draws them for a narrow screen.
 *
 * The table scrolls inside the card, the column headings stay at its top, and when its
 * columns are wider than the screen it scrolls sideways with Acquired held at the left. A
 * fade at the right edge and a thin bar under the table say there is more to the right.
 * Every column is one line while the card is wide enough; a part of a lot's count breaks
 * ("taken", then "of open") before the table scrolls.
 */
export function LotCard({ preview }: { preview: FifoPreview }) {
    const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
    const rowCount = preview.state === 'ready' ? preview.rows.length : 0;
    const reach = useSidewaysReach(scroller, rowCount);

    if (preview.state === 'hidden') return null;

    if (preview.state === 'loading' || preview.state === 'error') {
        return (
            <section
                aria-label={preview.label}
                aria-busy={preview.state === 'error' ? undefined : true}
                className={BOX}
            >
                {preview.state === 'error' ? (
                    <p role="alert" className="px-3 py-2.5 text-state-danger">{preview.message}</p>
                ) : (
                    <p className="px-3 py-2.5 text-text-subtle">{preview.message}</p>
                )}
            </section>
        );
    }

    const overflowing = reach.span < 1;
    return (
        <section aria-label={preview.label} className={BOX}>
            <div className="flex items-start justify-between gap-3 px-3 py-2.5 text-text">
                <span className="text-[0.9375rem] font-semibold leading-5">{preview.headline}</span>
                <span className="flex flex-none flex-col items-end">
                    <span className="text-text-muted">{preview.basisCaption}</span>
                    <span className="font-mono text-[0.9375rem] font-semibold leading-5 tabular-nums">{preview.totalBasis}</span>
                </span>
            </div>

            {/* Read out as they appear: the shortfall is an error the save refuses
                (ADR-0023 §I), the may-differ line an advisory. */}
            {preview.shortfallSentence !== null ? (
                <p role="alert" className="mx-3 mb-2 rounded bg-state-danger-soft px-2 py-1.5 text-state-danger">
                    {preview.shortfallSentence}
                </p>
            ) : null}

            {preview.mayDifferSentence !== null ? (
                <p role="status" className="mx-3 mb-2 text-text-muted">{preview.mayDifferSentence}</p>
            ) : null}

            {preview.roundingSentence !== null ? (
                <p className="mx-3 mb-2 text-text-muted">{preview.roundingSentence}</p>
            ) : null}

            {preview.rows.length > 0 ? (
                <div className="border-t border-border">
                    <div className="relative">
                        <div
                            ref={setScroller}
                            // A scroll region is a Tab stop, so the table can be read and scrolled from a keyboard.
                            tabIndex={0}
                            role="region"
                            aria-label={preview.tableCaption}
                            className="scrollbar-themed max-h-fixed-256px overflow-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
                        >
                            {/* The table is the card's width, not its own widest: the browser narrows
                                it first by breaking a part of a lot's count, then, when the columns
                                still do not fit, the region scrolls sideways. */}
                            <table className="w-full min-w-full">
                                <caption className="sr-only">{preview.tableCaption}</caption>
                                <thead className="sticky top-0 z-20 whitespace-nowrap">
                                    {/* Headings in the desktop table's capitals, at the card's 13px. */}
                                    <tr className={cn('h-control-24px bg-surface-header font-semibold text-text-muted', CAPTION_CASE_CLASS)}>
                                        <th scope="col" className={cn(STICKY_FIRST, 'bg-surface-header pl-3 pr-1 text-left font-semibold')}>
                                            Acquired
                                        </th>
                                        <th scope="col" className="px-1 text-right font-semibold">Shares</th>
                                        <th scope="col" className="px-1 text-right font-semibold">Unit cost</th>
                                        <th scope="col" className="pl-1 pr-3 text-right font-semibold">Basis</th>
                                    </tr>
                                </thead>
                                <tbody className="font-mono tabular-nums">
                                    {preview.rows.map((r) => {
                                        const { taken, availableLine } = sharesTakenParts(r.shares);
                                        return (
                                            <tr key={r.lotId} className="h-control-30px border-t border-border/50">
                                                <td className={cn(STICKY_FIRST, 'whitespace-nowrap pl-3 pr-1 text-left text-text-muted')}>
                                                    {r.acquired}
                                                </td>
                                                {/* A part of a lot reads "taken of available" on one line, as the design draws
                                                    it. Only when the card is too narrow does it break, and only at the space
                                                    between the count taken and "of": each half is kept whole. */}
                                                <td className={cn('px-1 py-1 text-right leading-tight', availableLine === null && 'whitespace-nowrap')}>
                                                    {availableLine === null ? taken : (
                                                        <>
                                                            <span className="whitespace-nowrap">{taken}</span>
                                                            {' '}
                                                            <span className="whitespace-nowrap">{availableLine}</span>
                                                        </>
                                                    )}
                                                </td>
                                                <td className="whitespace-nowrap px-1 text-right">{r.unitCost}</td>
                                                <td className="whitespace-nowrap pl-1 pr-3 text-right text-text">{r.basis}</td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                        {reach.more ? (
                            <div
                                aria-hidden
                                data-testid="lot-card-fade"
                                className="pointer-events-none absolute inset-y-0 right-0 w-fixed-36px bg-linear-to-r from-transparent to-surface"
                            />
                        ) : null}
                    </div>
                    {overflowing ? (
                        <div aria-hidden className="relative h-fixed-2px bg-border" data-testid="lot-card-position">
                            <div
                                className="absolute inset-y-0 rounded bg-text-subtle"
                                style={{ left: `${reach.start * 100}%`, width: `${reach.span * 100}%` }}
                            />
                        </div>
                    ) : null}
                </div>
            ) : null}
        </section>
    );
}
