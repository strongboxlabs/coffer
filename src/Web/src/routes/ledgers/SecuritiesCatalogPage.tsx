import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';

import { fetchVisibleLedgers } from '@/lib/api';
import { errorMessage } from '@/lib/errorMessage';
import type { SecuritySummary } from '@/lib/types';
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
import { catalogCardFigures } from './security/securityFigures';
import {
    DEFAULT_CATALOG_SORT, catalogSortValue, emptyCatalogWords, useSecurityCatalog, type CatalogSort,
} from './security/useSecurityCatalog';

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

    const [addOpen, setAddOpen] = useState(false);
    // A viewer reads the catalog and changes nothing in it: no price refresh, no
    // new security (the API refuses a viewer both).
    const { canEdit } = useLedgerRole(ledgerId);
    const catalog = useSecurityCatalog(ledgerId);
    const { search, setSearch, showInactive, setShowInactive, securitiesQuery, all, rows } = catalog;

    const ledgersQuery = useQuery({
        queryKey: ['ledgers'],
        queryFn: fetchVisibleLedgers,
    });

    const ledger = ledgersQuery.data?.find((l) => l.id === ledgerId);
    const empty = emptyCatalogWords({ search, all, canEdit });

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
                                    onClick={catalog.refresh}
                                    pending={catalog.isRefreshing}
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

                    {catalog.refreshLine?.failed ? (
                        <p role="alert" className="text-sm text-state-danger">
                            {catalog.refreshLine.text}
                        </p>
                    ) : catalog.refreshLine ? (
                        <p className="text-sm text-text-muted">
                            {catalog.refreshLine.text}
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
                            {catalog.countText}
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

                    {/* A failed read with nothing loaded says so above and does not also say there are none. */}
                    {securitiesQuery.isError && !rows ? null : (
                        <Panel>
                            {securitiesQuery.isPending ? (
                                <PanelBody>
                                    <p className="text-sm text-text-subtle">Loading…</p>
                                </PanelBody>
                            ) : !rows || rows.length === 0 ? (
                                <EmptyStateInline message={empty.message} hint={empty.hint} />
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
                    )}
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
    const [sort, setSort] = useState<SortState<CatalogSort> | null>(DEFAULT_CATALOG_SORT);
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
                {sorted.map((s) => {
                    const f = catalogCardFigures(s);
                    return (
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
                            {f.assetClass}
                        </td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums">
                            {f.quantity}
                        </td>
                        {/* The price, and the amount it makes, in the price's own
                            currency: a catalog lists securities priced in several. */}
                        <td className="px-4 py-2 text-right font-mono tabular-nums">
                            {f.price}
                        </td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums">
                            {f.amount}
                        </td>
                    </tr>
                    );
                })}
            </tbody>
        </table>
    );
}
