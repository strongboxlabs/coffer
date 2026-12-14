import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/lib/mutation';
import { Link, useNavigate, useParams } from '@tanstack/react-router';

import {
    fetchSecurities,
    fetchVisibleLedgers,
    refreshQuotes,
} from '@/lib/api';
import { errorMessage } from '@/lib/errorMessage';
import { invalidateConvertedReads, invalidateHomeReads } from '@/lib/registerInvalidation';
import { marketSeriesParts } from '@/lib/ledgerOperationDisplay';
import type {
    QuoteRunOutcome,
    SecuritySummary,
} from '@/lib/types';
import { Breadcrumb } from '@/components/ui/Breadcrumb';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { SortableTh } from '@/components/ui/SortableTh';
import { sortRows, type SortState } from '@/lib/tableSort';
import { EmptyStateInline } from '@/components/ui/EmptyState';
import { Panel, PanelBody } from '@/components/ui/Panel';
import {
    MainArea,
    MainPane,
    TopBar,
} from '@/components/ui/SidebarLayout';
import { useLedgerRole } from '@/lib/useLedgerRole';

import { AddSecurityDialog } from './components/AddSecurityDialog';
import { formatPrice, formatQuantity, formatCurrency, productAtMinorUnits } from '@/lib/money';

/**
 * `/ledgers/:lid/securities` — full Securities catalog. Searchable
 * table + `+ Add security` dialog. Row click navigates to the
 * Detail page. Deactivation lives on Detail (Q1 — modal-on-catalog,
 * inline-deactivate-on-detail keeps the catalog focused on adds).
 */
export function SecuritiesCatalogPage() {
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const navigate = useNavigate();
    const queryClient = useQueryClient();

    const [search, setSearch] = useState('');
    // Inactive securities are listed, greyed, until this is unticked (as closed accounts and
    // inactive categories are in the filter lists).
    const [showInactive, setShowInactive] = useState(true);
    const [addOpen, setAddOpen] = useState(false);
    // A viewer reads the catalog and changes nothing in it: no price refresh, no
    // new security (the API refuses a viewer both).
    const { canEdit } = useLedgerRole(ledgerId);
    const [refreshOutcome, setRefreshOutcome] =
        useState<QuoteRunOutcome | null>(null);

    const ledgersQuery = useQuery({
        queryKey: ['ledgers'],
        queryFn: fetchVisibleLedgers,
    });
    const securitiesQuery = useQuery({
        queryKey: ['securities', ledgerId, search],
        queryFn: () => fetchSecurities(ledgerId, search),
    });

    // ADR-0054 D3: on-demand, ledger-wide price refresh. Fans out to every
    // enabled quote provider server-side; the outcome (new / updated /
    // unresolved) renders inline. Invalidates the catalog so refreshed
    // "Latest price" cells repaint.
    const refreshMutation = useMutation({
        mutationFn: () => refreshQuotes(ledgerId),
        onSuccess: (outcome) => {
            setRefreshOutcome(outcome);
            void queryClient.invalidateQueries({
                queryKey: ['securities', ledgerId],
            });
            // New prices move the market value of every account holding a
            // refreshed security, which the sidebar's figures include (FU-052),
            // and the home screen's balances (ADR-0079).
            void queryClient.invalidateQueries({
                queryKey: ['accounts', ledgerId],
            });
            invalidateHomeReads(queryClient, ledgerId);
            // The refresh also fetches exchange rates and benchmark history (ADR-0114
            // D11), which every converted figure, the rates view and the benchmark
            // list's availability read.
            invalidateConvertedReads(queryClient, ledgerId);
        },
    });

    const ledger = ledgersQuery.data?.find((l) => l.id === ledgerId);
    const all = securitiesQuery.data;
    const rows = useMemo(
        () => (showInactive ? all : all?.filter((s) => s.isActive)),
        [all, showInactive],
    );

    return (
        <MainArea>
            <TopBar>
                <Breadcrumb
                    items={[
                        {
                            label: ledger?.name ?? 'Ledger',
                            node: ledger ? (
                                <Link
                                    to="/ledgers/$ledgerId"
                                    params={{ ledgerId }}
                                    className="hover:text-text"
                                >
                                    {ledger.name}
                                </Link>
                            ) : (
                                'Ledger'
                            ),
                        },
                        { label: 'Securities' },
                    ]}
                />
            </TopBar>
            <MainPane>
                <div className="mx-auto max-w-6xl space-y-4 p-5">
                    <header className="flex items-start justify-between gap-4">
                        <div>
                            <h1 className="text-xl font-semibold tracking-tight">
                                Securities
                            </h1>
                            <p className="mt-0.5 text-sm text-text-muted">
                                Catalog of investment instruments referenced by
                                this ledger's transactions.
                            </p>
                        </div>
                        {canEdit ? (
                            <div className="flex items-center gap-2">
                                <Button
                                    variant="secondary"
                                    size="sm"
                                    onClick={() => refreshMutation.mutate()}
                                    pending={refreshMutation.isPending}
                                    pendingLabel="Refreshing…"
                                >
                                    Refresh prices
                                </Button>
                                <Button
                                    variant="primary"
                                    size="sm"
                                    onClick={() => setAddOpen(true)}
                                >
                                    + Add security
                                </Button>
                            </div>
                        ) : null}
                    </header>

                    {refreshMutation.isError ? (
                        <p role="alert" className="text-sm text-state-danger">
                            Could not refresh prices:{' '}
                            {errorMessage(refreshMutation.error, 'Could not load securities.')}
                        </p>
                    ) : refreshOutcome ? (
                        <p className="text-sm text-text-muted">
                            {summarizeRefresh(refreshOutcome)}
                        </p>
                    ) : null}

                    <div className="flex items-center gap-3">
                        <input
                            type="search"
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            placeholder="Search by ticker, CUSIP, or name…"
                            className="w-full rounded border border-border bg-surface px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        />
                        <Checkbox
                            label="Show inactive securities"
                            wrapperClassName="whitespace-nowrap text-sm"
                            checked={showInactive}
                            onChange={(e) => setShowInactive(e.target.checked)}
                        />
                        <span className="whitespace-nowrap font-mono text-[0.6875rem] tabular-nums text-text-muted">
                            {rows !== undefined && all !== undefined && rows.length !== all.length
                                ? `${rows.length} of ${all.length} securities`
                                : `${rows?.length ?? 0} securities`}
                        </span>
                    </div>

                    {securitiesQuery.isError ? (
                        <Panel className="border-state-danger/40 bg-state-danger-soft">
                            <PanelBody>
                                <p role="alert" className="text-sm text-state-danger">
                                    {errorMessage(securitiesQuery.error, 'Could not load securities.')}
                                </p>
                            </PanelBody>
                        </Panel>
                    ) : null}

                    <Panel>
                        {securitiesQuery.isPending ? (
                            <PanelBody>
                                <p className="text-sm text-text-subtle">Loading…</p>
                            </PanelBody>
                        ) : !rows || rows.length === 0 ? (
                            <EmptyStateInline
                                message={
                                    search.length > 0
                                        ? `No securities match "${search}".`
                                        : all !== undefined && all.length > 0
                                            ? 'Every security is inactive.'
                                            : 'No securities yet.'
                                }
                                hint={
                                    search.length > 0
                                        ? 'Try a different search.'
                                        : all !== undefined && all.length > 0
                                            ? 'Tick Show inactive securities to list them.'
                                            : canEdit ? 'Add one manually or import from Moneydance.' : undefined
                                }
                            />
                        ) : (
                            <CatalogTable
                                ledgerId={ledgerId}
                                rows={rows}
                                onRowClick={(securityId) =>
                                    void navigate({
                                        to: '/ledgers/$ledgerId/securities/$securityId',
                                        params: { ledgerId, securityId },
                                    })
                                }
                            />
                        )}
                    </Panel>
                </div>
            </MainPane>

            {addOpen ? (
                <AddSecurityDialog
                    ledgerId={ledgerId}
                    onClose={() => setAddOpen(false)}
                    onCreated={(newId) => {
                        setAddOpen(false);
                        // Invalidate so the catalog refetches with
                        // the new row visible.
                        queryClient.invalidateQueries({
                            queryKey: ['securities', ledgerId],
                        });
                        void navigate({
                            to: '/ledgers/$ledgerId/securities/$securityId',
                            params: { ledgerId, securityId: newId },
                        });
                    }}
                />
            ) : null}
        </MainArea>
    );
}

function CatalogTable({
    ledgerId,
    rows,
    onRowClick,
}: {
    ledgerId: string;
    rows: readonly SecuritySummary[];
    onRowClick: (id: string) => void;
}) {
    // Until a header is pressed, the Ledger Hub's Securities-section order, so a user
    // bouncing between the hub and the full catalog sees the same sequence: market value
    // desc (qty × latest price), raw qty when there is no price, name as the tiebreaker.
    const [sort, setSort] = useState<SortState<CatalogSort> | null>({ key: 'amount', dir: 'desc' });
    const sorted = useMemo(
        () => sortRows(
            [...rows].sort((a, b) => a.name.localeCompare(b.name)),
            sort,
            catalogSortValue,
        ),
        [rows, sort],
    );
    return (
        <table className="w-full text-sm">
            <thead className="border-b border-border bg-surface-muted/40 text-[0.6875rem] uppercase tracking-wider text-text-muted">
                <tr>
                    <SortableTh label="Ticker" column="ticker" sort={sort} onSort={setSort} />
                    <SortableTh label="CUSIP" column="cusip" sort={sort} onSort={setSort} />
                    <SortableTh label="Name" column="name" sort={sort} onSort={setSort} />
                    <SortableTh label="Asset class" column="assetClass" sort={sort} onSort={setSort} />
                    <SortableTh label="Total qty" column="quantity" sort={sort} onSort={setSort} firstDir="desc" align="right" />
                    <SortableTh label="Latest price" column="price" sort={sort} onSort={setSort} firstDir="desc" align="right" />
                    <SortableTh label="Amount" column="amount" sort={sort} onSort={setSort} firstDir="desc" align="right" />
                </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
                {sorted.map((s) => (
                    <tr
                        key={s.id}
                        onClick={() => onRowClick(s.id)}
                        className={
                            'cursor-pointer transition-colors hover:bg-surface-hover ' +
                            (s.isActive ? '' : 'text-text-subtle')
                        }
                    >
                        <td className="px-4 py-2 font-medium">
                            {s.ticker ?? <span className="text-text-subtle">—</span>}
                        </td>
                        <td className="px-4 py-2 font-mono text-[0.75rem] tabular-nums text-text-muted">
                            {s.cusip ?? <span className="text-text-subtle">—</span>}
                        </td>
                        {/* The name is a link, so the keyboard opens a security
                            as a click anywhere on the row does. */}
                        <td className="px-4 py-2">
                            <Link
                                to="/ledgers/$ledgerId/securities/$securityId"
                                params={{ ledgerId, securityId: s.id }}
                                onClick={(e) => e.stopPropagation()}
                                className="rounded hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                            >
                                {s.name}
                            </Link>
                        </td>
                        <td className="px-4 py-2 text-[0.6875rem] uppercase tracking-wider text-text-muted">
                            {s.assetClass?.replace(/_/g, ' ') ?? '—'}
                        </td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums">
                            {s.totalQuantity !== 0
                                ? formatQuantity(s.totalQuantity)
                                : '—'}
                        </td>
                        {/* The price, and the amount it makes, in the price's own
                            currency: a catalog lists securities priced in several. */}
                        <td className="px-4 py-2 text-right font-mono tabular-nums">
                            {s.latestPrice !== null
                                ? formatPrice(s.latestPrice, s.priceCurrencyCode)
                                : '—'}
                        </td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums">
                            {s.totalQuantity !== 0 && s.latestPrice !== null
                                ? formatCurrency(
                                    productAtMinorUnits(s.totalQuantity, s.latestPrice, s.priceCurrencyCode),
                                    s.priceCurrencyCode)
                                : '—'}
                        </td>
                    </tr>
                ))}
            </tbody>
        </table>
    );
}

/** The columns the catalog sorts by. */
type CatalogSort = 'ticker' | 'cusip' | 'name' | 'assetClass' | 'quantity' | 'price' | 'amount';

/** A row's value in a sortable column; null when the row shows none ("—"). */
function catalogSortValue(s: SecuritySummary, key: CatalogSort): string | number | null {
    switch (key) {
        case 'ticker': return s.ticker;
        case 'cusip': return s.cusip;
        case 'name': return s.name;
        case 'assetClass': return s.assetClass;
        case 'quantity': return s.totalQuantity !== 0 ? s.totalQuantity : null;
        case 'price': return s.latestPrice;
        // The order the page opens in (and the hub's): value, else shares, never null.
        case 'amount': return sortKey(s);
    }
}

/** Sort key for the catalog list — matches the Ledger Hub's
 *  Securities-section order. Market value when priced
 *  (qty × latest); raw qty as fallback when no price exists. Zero
 *  for never-held securities so they sort to the end. */
function sortKey(s: SecuritySummary): number {
    if (s.totalQuantity === 0) return 0;
    if (s.latestPrice !== null) return Math.abs(s.totalQuantity * s.latestPrice);
    return Math.abs(s.totalQuantity);
}

/** One-line summary of a price-refresh outcome for the inline status. */
function summarizeRefresh(o: QuoteRunOutcome): string {
    const changed = o.pricesInserted + o.pricesUpdated;
    // Rates, benchmark days and currency checks are stored by the same run (ADR-0114 D11).
    const series = marketSeriesParts(o);
    if (changed === 0 && series.length > 0) {
        const parts = [...series];
        if (o.securitiesUnresolved.length > 0) parts.push(`${o.securitiesUnresolved.length} unresolved`);
        return `No prices updated. Stored ${parts.join(' · ')}.`;
    }
    if (changed === 0) {
        return o.securitiesUnresolved.length > 0
            ? `No prices updated — ${o.securitiesUnresolved.length} ${
                  o.securitiesUnresolved.length === 1
                      ? 'security'
                      : 'securities'
              } had no available quote.`
            : 'Prices are already up to date.';
    }
    const parts = [`${o.pricesInserted} new`];
    if (o.pricesUpdated > 0) parts.push(`${o.pricesUpdated} updated`);
    if (o.securitiesUnresolved.length > 0) {
        parts.push(`${o.securitiesUnresolved.length} unresolved`);
    }
    parts.push(...series);
    return `Refreshed prices: ${parts.join(' · ')}.`;
}

