import { useFifoPreview, type UseFifoPreviewArgs } from './useFifoPreview';

export { computeFifoPlan } from './useFifoPreview';
export type { BasisRounding, ConsumedLot, FifoPlan } from './useFifoPreview';

/** The box every state of the preview sits in: left under the shares fields, at most
 *  560px, so its four compact columns stay together; narrower, it fits the row. */
const BOX = 'mt-1 w-full min-w-0 max-w-fixed-560px rounded border border-border bg-surface text-[0.6875rem] shadow-sm';
const HEAD_CELL = 'px-2 py-1 font-semibold';
const CELL = 'whitespace-nowrap px-2 py-0.5';

/**
 * The desktop drawing of the FIFO consumption preview (state, figures and
 * sentences come from {@link useFifoPreview}): the open lots a Sell / SellXfr /
 * Transfer-shares save will consume or move, oldest first, and the cost basis
 * closed or carried.
 */
export function FifoPreviewPopover(props: UseFifoPreviewArgs) {
    const preview = useFifoPreview(props);

    if (preview.state === 'hidden') return null;

    if (preview.state === 'loading' || preview.state === 'error') {
        return (
            <section
                aria-label={preview.label}
                aria-busy={preview.state === 'error' ? undefined : true}
                className={BOX}
            >
                {preview.state === 'error' ? (
                    <p role="alert" className="px-2 py-1 text-state-danger">{preview.message}</p>
                ) : (
                    <p className="px-2 py-1 text-text-subtle">{preview.message}</p>
                )}
            </section>
        );
    }

    return (
        <section aria-label={preview.label} className={BOX}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-2 py-1 text-text">
                <span className="font-semibold">{preview.headline}</span>
                <span>
                    {preview.basisCaption}{' '}
                    <span className="font-mono font-semibold tabular-nums">{preview.totalBasis}</span>
                </span>
            </div>

            {/* Read out as they appear: the shortfall is an error the save refuses
                (ADR-0023 §I), the may-differ line an advisory. */}
            {preview.shortfallSentence !== null ? (
                <p role="alert" className="mx-2 mb-1 rounded bg-state-danger-soft px-1.5 py-1 text-state-danger">
                    {preview.shortfallSentence}
                </p>
            ) : null}

            {preview.mayDifferSentence !== null ? (
                <p role="status" className="mx-2 mb-1 text-text-muted">
                    {preview.mayDifferSentence}
                </p>
            ) : null}

            {preview.roundingSentence !== null ? (
                <p className="mx-2 mb-1 text-text-muted">{preview.roundingSentence}</p>
            ) : null}

            {preview.rows.length > 0 ? (
                // Ten lots show whole, the column headings stay put while the rest
                // scroll, and the scrollbar is drawn in the theme's colours so the
                // overflow shows; narrower than its columns, the box scrolls sideways.
                <div className="scrollbar-themed max-h-fixed-256px overflow-auto border-t border-border">
                    <table className="w-full">
                        <caption className="sr-only">{preview.tableCaption}</caption>
                        <thead className="sticky top-0">
                            <tr className="bg-surface-header text-[0.625rem] uppercase tracking-wider text-text-muted">
                                <th scope="col" className={`${HEAD_CELL} text-left`}>Acquired</th>
                                <th scope="col" className={`${HEAD_CELL} text-right`}>Shares</th>
                                <th scope="col" className={`${HEAD_CELL} text-right`}>Unit cost</th>
                                <th scope="col" className={`${HEAD_CELL} text-right`}>Basis</th>
                            </tr>
                        </thead>
                        <tbody className="font-mono tabular-nums">
                            {preview.rows.map((r) => (
                                <tr key={r.lotId} className="border-t border-border/50">
                                    <td className={`${CELL} text-text-muted`}>{r.acquired}</td>
                                    <td className={`${CELL} text-right`}>{r.shares}</td>
                                    <td className={`${CELL} text-right`}>{r.unitCost}</td>
                                    <td className={`${CELL} text-right text-text`}>{r.basis}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : null}
        </section>
    );
}
