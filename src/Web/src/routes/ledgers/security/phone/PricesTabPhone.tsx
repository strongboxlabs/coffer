import { useMemo, useState } from 'react';

import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { cn } from '@/lib/cn';
import { formatLedgerDate as formatDate } from '@/lib/dates';
import { formatPrice } from '@/lib/money';
import { sortRows, type SortState } from '@/lib/tableSort';
import type { SecurityPriceRow } from '@/lib/types';

import { TableFilterSheet } from '../../phone/TableFilterSheet';
import { NO_TABLE_FILTER, tableFilterCount, type TableFilterValue } from '../../phone/tableFilterModel';
import { SortSheet } from '../../register/investment/phone/ViewSheets';
import { WindowedList } from '../../phone/useWindowedList';
import {
    NO_PRICE_FILTER, filterPrices, hasDates, priceSortValue, priceSourceLabel, rowsSummary,
    type PriceFilter, type PriceSortKey,
} from '../securityTableModel';
import { FilterControl, SortControl } from './SecurityControls';
import { CardFrame, LoadingMore, PagingError, PhoneLoading, PhoneReadError } from './securityPhoneParts';
import { PRICES_NEWEST_FIRST } from './securityTableFilters';

const DASH = '—';

/** The columns the Sort sheet offers, in the order and words of the desktop's table heads. */
const COLUMNS: readonly PriceSortKey[] = ['asOf', 'price', 'high', 'low', 'volume', 'source'];

const COLUMN_LABEL: Readonly<Record<PriceSortKey, string>> = {
    asOf: 'As of',
    price: 'Price',
    high: 'High',
    low: 'Low',
    volume: 'Volume',
    source: 'Source',
};

/** Dates and figures start newest or largest first, the source A to Z, as the desktop's heads do. */
const firstDir = (column: PriceSortKey): 'asc' | 'desc' => (column === 'source' ? 'asc' : 'desc');

/** The id of the sheet's Sources list (the desktop popover's own word for it is "Sources"). */
const SOURCES_LIST = 'sources';

// A security's Prices filter (`securityTableModel`: a date range and the sources kept) and the phone's
// table filter sheet (`TableFilterSheet`: the same dimensions as one value) are two shapes of one
// filter. The tab keeps the model's, which the desktop's rule reads (`filterPrices`), and maps it to
// and from the sheet's at the edges, as the Transactions tab does.

function priceFilterToValue(f: PriceFilter): TableFilterValue {
    return {
        ...NO_TABLE_FILTER,
        dateFrom: f.dates.from,
        dateTo: f.dates.to,
        lists: { [SOURCES_LIST]: f.sources },
    };
}

function priceFilterFromValue(v: TableFilterValue): PriceFilter {
    return { dates: { from: v.dateFrom, to: v.dateTo }, sources: v.lists[SOURCES_LIST] ?? [] };
}

/** A volume as the desktop prints it: whole numbers with the locale's grouping. */
function formatInteger(n: number): string {
    return new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(n);
}

/**
 * What the desktop keeps in the tooltip of an unbacked price's source (`SecurityPricesTab`), which a
 * phone has no hover for: said under the source as a line of its own. A viewer is not told to edit.
 */
function unbackedNote(canEdit: boolean): string {
    return 'No transaction currently produces this price — '
        + 'the trade behind it was deleted or edited. '
        + 'It may still be correct.'
        + (canEdit ? ' Edit it to keep it as a price you set, or delete it.' : '');
}

/**
 * The security's prices on a phone (ADR-0135), every one loaded: one card per price, newest first,
 * over the desktop tab's own read and rules. A card is the date and the price in its own currency,
 * then High, Low and Volume, then the source. An unbacked source is struck through (the source word
 * only: a struck-through card would read as deleted) with the desktop's tooltip words printed as a
 * line under it. For an editor the card opens the Edit price sheet, and "+ Add price" at 48px sits
 * above the list, in every state, so the first price can be added to an empty tab; a viewer's cards
 * are plain text and there is no button.
 *
 * A Sort button and a Filter button sit above the cards, as on the Transactions tab (ADR-0135, the
 * Prices tab filter and sort: the owner's decision that the phone tab filters and sorts as the
 * desktop's does): the Filter sheet offers the desktop's date range and its Sources list (nothing applies until
 * its Done), and the Sort sheet every column of the desktop's table, from newest first. What the
 * filter keeps, what a column sorts by and what the toolbar says of the rows are the desktop's own
 * (`securityTableModel`), so both layouts show the same rows in the same order. A price is not money
 * in this tab's rules: no figure is rounded or summed, and the filter and sort read the stored values.
 * The list is windowed with no bound (a ten-year daily history is thousands of rows), and while pages
 * are still arriving "Loading more…" stands at its end.
 *
 * The view (`filter`, `sort`) is the page's when it passes one, so it outlives a switch to another tab
 * as the desktop's does; otherwise the tab keeps its own.
 */
export function PricesTabPhone({
    rows, isPending, isError, error, loading, onRetry, onAdd, onEdit, scrollParent,
    filter: heldFilter, onFilter: holdFilter, sort: heldSort, onSort: holdSort,
}: {
    rows: readonly SecurityPriceRow[];
    isPending: boolean;
    isError: boolean;
    error: unknown;
    /** Pages are still arriving. */
    loading: boolean;
    onRetry: () => void;
    /** Absent for a viewer: there is no + Add price. */
    onAdd?: () => void;
    /** Absent for a viewer: a card reads, and opens nothing. */
    onEdit?: (row: SecurityPriceRow) => void;
    scrollParent: HTMLElement | null;
    /** The page's filter and sort, held above the tab; the tab's own when absent. */
    filter?: PriceFilter;
    onFilter?: (next: PriceFilter) => void;
    sort?: SortState<PriceSortKey>;
    onSort?: (next: SortState<PriceSortKey>) => void;
}) {
    const [ownFilter, setOwnFilter] = useState<PriceFilter>(NO_PRICE_FILTER);
    const [ownSort, setOwnSort] = useState<SortState<PriceSortKey>>(PRICES_NEWEST_FIRST);
    const filter = heldFilter ?? ownFilter;
    const onFilter = holdFilter ?? setOwnFilter;
    const sort = heldSort ?? ownSort;
    const onSort = holdSort ?? setOwnSort;
    const [sheet, setSheet] = useState<'filter' | 'sort' | null>(null);

    const filtered = hasDates(filter.dates) || filter.sources.length > 0;
    const kept = useMemo(() => filterPrices(rows, filter), [rows, filter]);
    const shown = useMemo(() => sortRows(kept, sort, priceSortValue), [kept, sort]);
    // The sources the prices have, each once, by the desktop's word for it.
    const sourceOptions = useMemo(
        () => [...new Set(rows.map((p) => p.source))]
            .map((id) => ({ id, label: priceSourceLabel(id) }))
            .sort((a, b) => a.label.localeCompare(b.label)),
        [rows],
    );

    function body() {
        if (isPending) return <PhoneLoading />;
        if (isError && rows.length === 0) return <PhoneReadError error={error} fallback="Could not load this security." />;
        if (rows.length === 0 && !loading) return <EmptyState message="No prices recorded yet." />;
        // The desktop's toolbar line for a filter ("3 of 24 match"). While pages arrive it would count
        // the rows loaded so far, so the list's own foot ("Loading more…") speaks then instead; once
        // they are all in, the rows held are every row there is.
        const summary = loading
            ? null
            : rowsSummary({ loaded: rows.length, total: rows.length, matching: kept.length, filtered, loading });
        return (
            <>
                <div className="flex items-center gap-2">
                    <SortControl column={COLUMN_LABEL[sort.key]} dir={sort.dir} onClick={() => setSheet('sort')} />
                    <FilterControl
                        count={tableFilterCount(priceFilterToValue(filter))}
                        onClick={() => setSheet('filter')}
                    />
                </div>
                {summary !== null ? (
                    <p className="font-mono text-[0.8125rem] tabular-nums text-text-muted">{summary}</p>
                ) : null}
                {isError ? (
                    <PagingError error={error} fallback="Could not load the rest of the prices." onRetry={onRetry} />
                ) : null}
                {kept.length === 0 ? (
                    <EmptyState message="No prices match the filter." hint="Take a filter off, or Clear all." />
                ) : (
                    <>
                        <WindowedList
                            rows={shown}
                            getRowKey={(p) => p.id}
                            renderRow={(p) => (
                                <div className="pb-2">
                                    <PriceCard price={p} onEdit={onEdit} />
                                </div>
                            )}
                            scrollParent={scrollParent}
                        />
                        {loading ? <LoadingMore /> : null}
                    </>
                )}
                {sheet === 'sort' ? (
                    <SortSheet
                        sort={{ column: sort.key, dir: sort.dir }}
                        columns={COLUMNS}
                        labelOf={(c) => COLUMN_LABEL[c]}
                        firstDir={firstDir}
                        onPick={(next) => {
                            onSort({ key: next.column, dir: next.dir });
                            setSheet(null);
                        }}
                        onClose={() => setSheet(null)}
                    />
                ) : null}
                {sheet === 'filter' ? (
                    <TableFilterSheet
                        value={priceFilterToValue(filter)}
                        onApply={(next) => {
                            onFilter(priceFilterFromValue(next));
                            setSheet(null);
                        }}
                        onClose={() => setSheet(null)}
                        lists={[{ id: SOURCES_LIST, title: 'Sources', rows: sourceOptions }]}
                    />
                ) : null}
            </>
        );
    }

    return (
        <div className="space-y-2">
            {onAdd !== undefined ? (
                <Button type="button" variant="secondary" size="touch" className="w-full" onClick={onAdd}>
                    + Add price
                </Button>
            ) : null}
            {body()}
        </div>
    );
}

function PriceCard({ price: p, onEdit }: { price: SecurityPriceRow; onEdit?: (row: SecurityPriceRow) => void }) {
    const date = formatDate(p.asOf);
    return (
        <CardFrame className={cn('relative', onEdit !== undefined && 'active:bg-surface-hover')}>
            <div className="flex items-baseline justify-between gap-3">
                {onEdit !== undefined ? (
                    <button
                        type="button"
                        aria-label={`Edit price for ${date}`}
                        aria-haspopup="dialog"
                        onClick={() => onEdit(p)}
                        // The whole card is the target: the button's box is stretched over it.
                        className="rounded text-left font-medium after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-accent"
                    >
                        {date}
                    </button>
                ) : (
                    <span className="font-medium">{date}</span>
                )}
                <span className="flex-none font-mono tabular-nums">{formatPrice(p.price, p.currencyCode)}</span>
            </div>
            <p className="mt-0.5 text-[0.8125rem] text-text-muted">
                High <span className="font-mono tabular-nums">{p.high !== null ? formatPrice(p.high, p.currencyCode) : DASH}</span>
                {' · '}
                Low <span className="font-mono tabular-nums">{p.low !== null ? formatPrice(p.low, p.currencyCode) : DASH}</span>
                {' · '}
                Volume <span className="font-mono tabular-nums">{p.volume !== null ? formatInteger(p.volume) : DASH}</span>
            </p>
            <p className="text-[0.8125rem] text-text-muted">
                Source:{' '}
                {/* Struck through, and ONLY the source word: a struck-through card reads as deleted,
                    and this one is not. What is no longer true is the claim the word makes: that a
                    trade produced this price. */}
                {p.unbacked ? (
                    <span className="line-through decoration-state-warning decoration-2">
                        {priceSourceLabel(p.source)}
                    </span>
                ) : (
                    priceSourceLabel(p.source)
                )}
            </p>
            {p.unbacked ? (
                <p className="mt-0.5 text-[0.8125rem] text-text-muted">{unbackedNote(onEdit !== undefined)}</p>
            ) : null}
        </CardFrame>
    );
}
