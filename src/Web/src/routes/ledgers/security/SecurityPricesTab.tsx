import { useMemo, useState } from 'react';
import { Pencil } from 'lucide-react';

import { formatLedgerDate as formatDate } from '@/lib/dates';
import { errorMessage } from '@/lib/errorMessage';
import { formatPrice } from '@/lib/money';
import { sortRows, type SortState } from '@/lib/tableSort';
import type { SecurityPriceRow } from '@/lib/types';
import { EmptyStateInline } from '@/components/ui/EmptyState';
import { LinkButton } from '@/components/ui/CheckList';
import { PanelBody } from '@/components/ui/Panel';
import { SortableTh } from '@/components/ui/SortableTh';
import { TableFilter } from '@/components/ui/TableFilter';

import {
    NO_PRICE_FILTER,
    filterPrices,
    hasDates,
    priceSortValue,
    priceSourceLabel,
    rowsSummary,
    type PriceFilter,
    type PriceSortKey,
} from './securityTableModel';

function formatInteger(n: number): string {
    return new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(n);
}

/**
 * The security's prices, every one loaded: sorted by any column (newest first until a
 * header is pressed) and filtered by date range and source. A price opens its editor from
 * its date, which is the row's button, or from a click anywhere on the row; a pencil beside
 * the date shows on hover and focus. A viewer reads the rows and opens none.
 */
export function SecurityPricesTab({
    rows, total, isPending, isError, error, loading, onRetry, onEdit, editControl,
}: {
    rows: readonly SecurityPriceRow[];
    total: number;
    isPending: boolean;
    isError: boolean;
    error: unknown;
    loading: boolean;
    onRetry: () => void;
    /** Absent for a viewer: a row reads, and opens nothing. */
    onEdit?: (row: SecurityPriceRow) => void;
    /** The ref for a row's edit button, for when its row goes (useRowRemovalFocus). */
    editControl: (id: string) => (el: HTMLElement | null) => void;
}) {
    const [filter, setFilter] = useState<PriceFilter>(NO_PRICE_FILTER);
    const [sort, setSort] = useState<SortState<PriceSortKey> | null>({ key: 'asOf', dir: 'desc' });

    const filtered = hasDates(filter.dates) || filter.sources.length > 0;
    const kept = useMemo(() => filterPrices(rows, filter), [rows, filter]);
    const shown = useMemo(() => sortRows(kept, sort, priceSortValue), [kept, sort]);
    const sourceOptions = useMemo(
        () => [...new Set(rows.map((p) => p.source))]
            .map((id) => ({ id, label: priceSourceLabel(id) }))
            .sort((a, b) => a.label.localeCompare(b.label)),
        [rows],
    );

    if (isPending) return <PanelBody><p className="text-sm text-text-subtle">Loading…</p></PanelBody>;
    if (isError && rows.length === 0) {
        return (
            <PanelBody>
                <p role="alert" className="text-sm text-state-danger">
                    {errorMessage(error, 'Could not load this security.')}
                </p>
            </PanelBody>
        );
    }
    if (rows.length === 0 && !loading) return <EmptyStateInline message="No prices recorded yet." />;

    return (
        <>
            <TableFilter
                dates={filter.dates}
                onDates={(dates) => setFilter({ ...filter, dates })}
                onClearAll={() => setFilter(NO_PRICE_FILTER)}
                lists={[{
                    key: 'sources', label: 'Sources', options: sourceOptions, selected: filter.sources,
                    onChange: (sources) => setFilter({ ...filter, sources }),
                }]}
                summary={rowsSummary({ loaded: rows.length, total, matching: kept.length, filtered, loading })}
            />
            {isError ? (
                <div role="alert" className="flex items-center gap-3 border-b border-border px-4 py-2 text-xs text-state-danger">
                    {errorMessage(error, 'Could not load the rest of the prices.')}
                    <LinkButton onClick={onRetry}>Try again</LinkButton>
                </div>
            ) : null}
            {kept.length === 0 ? (
                <EmptyStateInline message="No prices match the filter." hint="Take a filter off, or Clear all." />
            ) : (
                <table className="w-full text-sm">
                    <thead className="border-b border-border text-[0.6875rem] uppercase tracking-wider text-text-muted">
                        <tr>
                            <SortableTh label="As of" column="asOf" sort={sort} onSort={setSort} firstDir="desc" />
                            <SortableTh label="Price" column="price" sort={sort} onSort={setSort} firstDir="desc" align="right" />
                            <SortableTh label="High" column="high" sort={sort} onSort={setSort} firstDir="desc" align="right" />
                            <SortableTh label="Low" column="low" sort={sort} onSort={setSort} firstDir="desc" align="right" />
                            <SortableTh label="Volume" column="volume" sort={sort} onSort={setSort} firstDir="desc" align="right" />
                            <SortableTh label="Source" column="source" sort={sort} onSort={setSort} />
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                        {shown.map((p) => (
                            <tr
                                key={p.id}
                                // A click anywhere on the row opens it through its date
                                // button, which takes focus first: the dialog then gives focus
                                // back to it (or, once the row has gone, to the next row's)
                                // when it closes.
                                onClick={onEdit ? (e) => {
                                    e.currentTarget.querySelector<HTMLElement>('[data-edit-price]')?.focus();
                                    onEdit(p);
                                } : undefined}
                                className={'group ' + (onEdit ? 'cursor-pointer hover:bg-surface-hover' : '')}
                            >
                                <td className="px-4 py-2 font-mono text-[0.75rem] tabular-nums">
                                    {onEdit ? (
                                        <button
                                            ref={editControl(p.id)}
                                            type="button"
                                            data-edit-price
                                            aria-label={`Edit price for ${formatDate(p.asOf)}`}
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                onEdit(p);
                                            }}
                                            className="inline-flex items-center gap-1.5 rounded text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                        >
                                            {formatDate(p.asOf)}
                                            <Pencil
                                                aria-hidden
                                                className="size-icon-xs text-text-subtle opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
                                            />
                                        </button>
                                    ) : formatDate(p.asOf)}
                                </td>
                                {/* A price row carries its own currency. */}
                                <td className="px-4 py-2 text-right font-mono tabular-nums">
                                    {formatPrice(p.price, p.currencyCode)}
                                </td>
                                <td className="px-4 py-2 text-right font-mono tabular-nums text-text-muted">
                                    {p.high !== null ? formatPrice(p.high, p.currencyCode) : '—'}
                                </td>
                                <td className="px-4 py-2 text-right font-mono tabular-nums text-text-muted">
                                    {p.low !== null ? formatPrice(p.low, p.currencyCode) : '—'}
                                </td>
                                <td className="px-4 py-2 text-right font-mono tabular-nums text-text-muted">
                                    {p.volume !== null ? formatInteger(p.volume) : '—'}
                                </td>
                                <td className="px-4 py-2 text-left text-[0.6875rem] text-text-muted">
                                    {/* Struck through, and ONLY the source word — a
                                        struck-through row reads as deleted, and this
                                        row is not. What is no longer true is the
                                        claim the word makes: that a trade produced
                                        this price. The title carries the rest,
                                        because a strikethrough alone is a rebus. */}
                                    {p.unbacked ? (
                                        <span
                                            className="line-through decoration-state-warning decoration-2"
                                            title={
                                                'No transaction currently produces this price — '
                                                + 'the trade behind it was deleted or edited. '
                                                + 'It may still be correct.'
                                                + (onEdit ? ' Edit it to keep it as a price you set, or delete it.' : '')
                                            }
                                        >
                                            {priceSourceLabel(p.source)}
                                        </span>
                                    ) : (
                                        priceSourceLabel(p.source)
                                    )}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
        </>
    );
}
