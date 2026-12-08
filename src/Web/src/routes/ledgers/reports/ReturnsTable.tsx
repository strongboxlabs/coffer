import { cn } from '@/lib/cn';
import { formatCurrency } from '@/lib/money';
import type { RateUnavailable } from '@/lib/types';
import type { ReturnsBenchmark, ReturnsReason, ReturnsSeries } from '@/types/report';

import { NoRate } from '../home/Money';
import {
    benchmarkLabel, drawableBenchmark, formatFraction, formatIndex, formatRate,
    reasonSentence, reasonShort, returnsNote, seriesName,
} from './returnsModel';

const TH = 'sticky top-0 z-10 border-b border-border bg-surface-muted px-2 py-1 text-right text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted';
const TD = 'whitespace-nowrap border-b border-border px-2 py-1 text-right font-mono tabular-nums text-text';
const NIL = 'whitespace-nowrap border-b border-border px-2 py-1 text-right font-mono tabular-nums text-text-subtle';

/**
 * Returns as a table: the verifiable counterpart of the chart. One block per
 * series, a row per period end.
 *
 * Every figure is the server's. The period return is derived there from the
 * index, the money-weighted rate of the 12 months ending at each row is solved
 * there, and this table adds, chains and annualises nothing. A figure the server could not give is a dash,
 * and the reason is said in words beside it: in the money-weighted cell when
 * that is the one missing, in the Note column otherwise. A figure that needs a
 * missing exchange rate reads "no rate", naming the pair and day on hover
 * (ADR-0114 D9).
 *
 * With a benchmark that is the ledger's, a column beside Index carries each
 * block's own benchmark, rebased by the server to that block's first invested
 * point (ADR-0114 D3).
 */
export function ReturnsTable({ series, benchmark = null, sinceInception, scrollClassName }: {
    series: readonly ReturnsSeries[];
    /** The result's benchmark; a column only while it is the ledger's. */
    benchmark?: ReturnsBenchmark | null;
    /** Whether the range starts at inception, where the first valued row is the first
     *  invested point; a range of dates starts wherever it opens. */
    sinceInception: boolean;
    scrollClassName: string;
}) {
    const bench = drawableBenchmark(benchmark) ? benchmark : null;
    return (
        // Relative, so the screen-reader text in the cells (absolutely placed) is
        // contained by this scroll box. Unpositioned, its containing block is the page's
        // scroll area, where each sits as far down as its row and stretches the page: a
        // second scrollbar beside the table's own.
        <div className={cn('relative', scrollClassName)}>
            <table className="w-full border-collapse text-xs">
                <thead>
                    <tr>
                        <th className={cn(TH, 'text-left')}>Period end</th>
                        <th className={TH}>Index</th>
                        {bench ? (
                            <th
                                className={cn(TH, 'whitespace-nowrap')}
                                title={`${benchmarkLabel(bench.name, bench.symbol)}: total return, set to 100 at this block’s first invested point`}
                            >
                                {bench.symbol} index<span className="sr-only">, benchmark, total return</span>
                            </th>
                        ) : null}
                        <th className={TH}>Period return</th>
                        <th className={TH}>Days covered</th>
                        <th className={TH}>Gain</th>
                        <th className={TH} title="Money-weighted return over the 12 months ending at this period end">
                            Money-weighted, 12 mo
                        </th>
                        <th className={cn(TH, 'w-full text-left')}>Note</th>
                    </tr>
                </thead>
                {series.map((s) => (
                    <SeriesRows
                        key={s.scope === 'account' ? s.accountId : s.scope}
                        series={s}
                        heading={series.length > 1}
                        benchmark={bench}
                        sinceInception={sinceInception}
                    />
                ))}
            </table>
        </div>
    );
}

/**
 * A figure the server left null: "no rate" when it needed a missing exchange rate and
 * the server named it, else a dash, with the reason on hover and spoken when `speak`.
 */
function NullCell({ reason, missing, speak }: {
    reason: ReturnsReason | null;
    missing: readonly RateUnavailable[];
    /** Off where the Note column already says why. */
    speak: boolean;
}) {
    if (reason === 'rate_unavailable' && missing.length > 0) {
        return <td className={NIL}><NoRate missing={missing} /></td>;
    }
    const sentence = speak ? reasonSentence(reason) : '';
    return (
        <td className={NIL} title={sentence === '' ? undefined : sentence}>
            —
            {sentence === '' ? null : <span className="sr-only">{sentence}</span>}
        </td>
    );
}

function SeriesRows({ series, heading, benchmark, sinceInception }: {
    series: ReturnsSeries;
    heading: boolean;
    benchmark: ReturnsBenchmark | null;
    sinceInception: boolean;
}) {
    return (
        <tbody>
            {heading ? (
                // The series heads its own row group, so a screen reader says it with each
                // of the rows under it: every series lists the same period ends, and the
                // period end alone cannot tell the ledger's row from an account's. A column
                // group scope would head nothing, as the table has no column groups.
                <tr data-series-heading>
                    <th scope="rowgroup" colSpan={benchmark ? 8 : 7} className="border-b border-border bg-surface-muted px-2 py-1 text-left text-[0.6875rem] font-semibold text-text-muted">
                        {seriesName(series)}
                        {/* The currency is spoken in its own words, with its separator: the
                            margin that sets it off on screen is no break in the name a screen
                            reader reads, which would join the two, and a separator at the edge
                            of an element is trimmed from that name. */}
                        {series.scope === 'account' ? (
                            <>
                                <span aria-hidden="true" className="ml-2 font-normal text-text-subtle">{series.currencyCode}</span>
                                <span className="sr-only">, {series.currencyCode}</span>
                            </>
                        ) : null}
                    </th>
                </tr>
            ) : null}
            {series.points.map((p, i) => (
                <tr key={p.periodEnd}>
                    {/* The period end heads its row, so each figure is read with its
                        date. At the weight a plain cell had: a header cell is bold. */}
                    <th scope="row" className="whitespace-nowrap border-b border-border px-2 py-1 text-left font-mono font-normal tabular-nums text-text">
                        {p.periodEnd.slice(0, 10)}
                    </th>
                    {p.index === null
                        ? <NullCell reason={p.indexUnavailableReason} missing={p.rateUnavailable} speak={false} />
                        : <td className={TD}>{formatIndex(p.index)}</td>}
                    {benchmark === null ? null : p.benchmark === null ? (
                        // The Note says why: the index's own reason, or the benchmark's.
                        <NullCell reason={p.benchmarkUnavailableReason} missing={p.benchmarkRateUnavailable} speak={false} />
                    ) : (
                        <td className={TD}>{formatIndex(p.benchmark)}</td>
                    )}
                    <td className={p.periodReturn === null ? NIL : TD}>
                        {p.periodReturn === null ? '—' : formatFraction(p.periodReturn)}
                    </td>
                    <td className={p.index === null ? NIL : TD}>{p.index === null ? '—' : p.coveredDays}</td>
                    {p.gain === null ? (
                        <NullCell reason={p.gainUnavailableReason} missing={p.rateUnavailable} speak />
                    ) : (
                        <td className={TD}>{formatCurrency(p.gain, series.currencyCode)}</td>
                    )}
                    {p.mwrTrailingYear === null ? (
                        <td className="whitespace-nowrap border-b border-border px-2 py-1 text-right text-[0.6875rem] text-text-muted" title={reasonSentence(p.mwrUnavailableReason)}>
                            {p.mwrUnavailableReason === null ? '—' : reasonShort(p.mwrUnavailableReason)}
                        </td>
                    ) : (
                        <td className={TD}>{formatRate(p.mwrTrailingYear)}</td>
                    )}
                    <td className="border-b border-border px-2 py-1 text-left text-[0.6875rem] text-text-muted">
                        {returnsNote(series.points, i, benchmark, sinceInception)}
                    </td>
                </tr>
            ))}
        </tbody>
    );
}
