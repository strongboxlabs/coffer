import { Fragment, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Link } from '@tanstack/react-router';

import { fetchSecurityHoldings } from '@/lib/api';
import { formatLedgerDate as formatDate } from '@/lib/dates';
import { errorMessage } from '@/lib/errorMessage';
import { cn } from '@/lib/cn';
import { atDisplayPrecision, formatCurrency, formatPrice, formatQuantity } from '@/lib/money';
import { sortRows, type SortState, type SortValue } from '@/lib/tableSort';
import type { SecurityHolding } from '@/lib/types';
import { EmptyStateInline } from '@/components/ui/EmptyState';
import { PanelBody } from '@/components/ui/Panel';
import { SortableTh } from '@/components/ui/SortableTh';

import { NoRate } from '../home/Money';

type HoldingSort = 'account' | 'quantity' | 'avgCost' | 'cost' | 'value' | 'gain';

const sortValue = (h: SecurityHolding, key: HoldingSort): SortValue => {
    switch (key) {
        case 'account': return h.accountName;
        case 'quantity': return h.quantity;
        case 'avgCost': return h.quantity !== 0 ? h.costBasis / h.quantity : null;
        case 'cost': return h.costBasis;
        case 'value': return h.value;
        case 'gain': return h.unrealizedGain;
    }
};

/** A gain: signed by its colour only, red when it is a loss as it prints, never green (ADR-0023 §H). */
const gainClass = (gain: number | null, currency: string) =>
    (gain !== null && atDisplayPrecision(gain, currency) < 0 ? 'text-state-danger' : '');

/**
 * Where the security is held today (the Holdings tab): one row per brokerage with its
 * shares, average cost, cost basis, value and unrealized gain in the brokerage's own
 * currency, each opening its open lots; then the total in the reporting currency, which
 * equals the page's figures above. The server's figures throughout; nothing is summed here.
 */
export function SecurityHoldingsTab({ ledgerId, securityId }: { ledgerId: string; securityId: string }) {
    const query = useQuery({
        // Under ['security', ledgerId], which every register write refreshes.
        queryKey: ['security', ledgerId, securityId, 'holdings'],
        queryFn: () => fetchSecurityHoldings(ledgerId, securityId),
    });
    const [sort, setSort] = useState<SortState<HoldingSort> | null>(null);
    const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());

    const data = query.data;
    const rows = useMemo(() => sortRows(data?.accounts ?? [], sort, sortValue), [data, sort]);

    if (query.isPending) return <PanelBody><p className="text-sm text-text-subtle">Loading…</p></PanelBody>;
    if (query.isError) {
        return (
            <PanelBody>
                <p role="alert" className="text-sm text-state-danger">
                    {errorMessage(query.error, 'Could not load where this security is held.')}
                </p>
            </PanelBody>
        );
    }
    if (rows.length === 0) return <EmptyStateInline message="No account holds this security today." />;

    // One account has its lots showing; with several, each opens on its own.
    const isOpen = (h: SecurityHolding) => (data!.accounts.length === 1 ? !opened.has(h.accountId) : opened.has(h.accountId));
    const toggle = (id: string) => setOpened((s) => {
        const next = new Set(s);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
    });
    const reporting = data!.currencyCode;
    const missing = data!.rateUnavailable ?? [];
    const money = (v: number | null, currency: string) => (v === null ? '—' : formatCurrency(v, currency));
    const th = 'text-[0.6875rem] uppercase tracking-wider text-text-muted';

    return (
        <table className="w-full text-sm">
            <thead className={cn('border-b border-border', th)}>
                <tr>
                    <SortableTh label="Account" column="account" sort={sort} onSort={setSort} />
                    <SortableTh label="Shares" column="quantity" sort={sort} onSort={setSort} firstDir="desc" align="right" />
                    <SortableTh label="Avg cost" column="avgCost" sort={sort} onSort={setSort} firstDir="desc" align="right" />
                    <SortableTh label="Cost basis" column="cost" sort={sort} onSort={setSort} firstDir="desc" align="right" />
                    <SortableTh label="Value" column="value" sort={sort} onSort={setSort} firstDir="desc" align="right" />
                    <SortableTh label="Unrealized" column="gain" sort={sort} onSort={setSort} firstDir="desc" align="right" />
                    <th scope="col" className="px-4 py-2 text-right font-semibold">Lots</th>
                </tr>
            </thead>
            <tbody>
                {rows.map((h) => {
                    const open = isOpen(h);
                    const c = h.currencyCode;
                    return (
                        <Fragment key={h.accountId}>
                            <tr className="border-b border-border/60 hover:bg-surface-hover">
                                <td className="px-4 py-2">
                                    <Link
                                        to="/ledgers/$ledgerId/accounts/$accountId"
                                        params={{ ledgerId, accountId: h.accountId }}
                                        className="text-accent hover:underline"
                                    >
                                        {h.accountName}
                                    </Link>
                                    <span className="ml-2 font-mono text-[0.6875rem] text-text-muted">{c}</span>
                                </td>
                                <td className="px-4 py-2 text-right font-mono tabular-nums">{formatQuantity(h.quantity)}</td>
                                <td className="px-4 py-2 text-right font-mono tabular-nums">
                                    {h.quantity !== 0 ? formatPrice(h.costBasis / h.quantity, c) : '—'}
                                </td>
                                <td className="px-4 py-2 text-right font-mono tabular-nums">{formatCurrency(h.costBasis, c)}</td>
                                <td className="px-4 py-2 text-right font-mono tabular-nums">
                                    {h.value === null && (h.rateUnavailable?.length ?? 0) > 0
                                        ? <NoRate missing={h.rateUnavailable!} />
                                        : money(h.value, c)}
                                </td>
                                <td className={cn('px-4 py-2 text-right font-mono tabular-nums', gainClass(h.unrealizedGain, c))}>
                                    {money(h.unrealizedGain, c)}
                                </td>
                                <td className="px-4 py-2 text-right">
                                    <button
                                        type="button"
                                        aria-expanded={open}
                                        aria-label={`${open ? 'Hide' : 'Show'} the lots of ${h.accountName}`}
                                        onClick={() => toggle(h.accountId)}
                                        className="inline-flex items-center gap-0.5 rounded-sm text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                    >
                                        {open
                                            ? <ChevronDown aria-hidden className="size-icon-xs" />
                                            : <ChevronRight aria-hidden className="size-icon-xs" />}
                                        {h.lots.length} {h.lots.length === 1 ? 'lot' : 'lots'}
                                    </button>
                                </td>
                            </tr>
                            {open ? (
                                <tr className="border-b border-border/60 bg-surface-muted/40">
                                    <td colSpan={7} className="p-0">
                                        <LotsTable holding={h} />
                                    </td>
                                </tr>
                            ) : null}
                        </Fragment>
                    );
                })}
                <tr className="bg-surface-muted/60 font-semibold">
                    <td className="px-4 py-2">Total <span className="font-normal text-text-muted">({reporting})</span></td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums">{formatQuantity(data!.totalQuantity)}</td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums">
                        {data!.totalCostBasis !== null && data!.totalQuantity !== 0
                            ? formatPrice(data!.totalCostBasis / data!.totalQuantity, reporting)
                            : '—'}
                    </td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums">
                        {data!.totalCostBasis === null ? <NoRate missing={missing} /> : formatCurrency(data!.totalCostBasis, reporting)}
                    </td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums">
                        {data!.totalValue === null ? (missing.length > 0 ? <NoRate missing={missing} /> : '—') : formatCurrency(data!.totalValue, reporting)}
                    </td>
                    <td className={cn('px-4 py-2 text-right font-mono tabular-nums', gainClass(data!.totalUnrealizedGain, reporting))}>
                        {data!.totalUnrealizedGain === null ? (missing.length > 0 ? <NoRate missing={missing} /> : '—') : formatCurrency(data!.totalUnrealizedGain, reporting)}
                    </td>
                    <td />
                </tr>
            </tbody>
        </table>
    );
}

/** A position's open lots, oldest first, in the brokerage's currency. */
function LotsTable({ holding: h }: { holding: SecurityHolding }) {
    const c = h.currencyCode;
    return (
        <table aria-label={`Lots of ${h.accountName}`} className="w-full text-[0.8125rem]">
            <thead className="text-[0.625rem] uppercase tracking-wider text-text-muted">
                <tr>
                    <th scope="col" className="py-1.5 pr-4 pl-10 text-left font-semibold">Acquired</th>
                    <th scope="col" className="px-4 py-1.5 text-left font-semibold">Term</th>
                    <th scope="col" className="px-4 py-1.5 text-right font-semibold">Shares</th>
                    <th scope="col" className="px-4 py-1.5 text-right font-semibold">Unit cost</th>
                    <th scope="col" className="px-4 py-1.5 text-right font-semibold">Cost</th>
                    <th scope="col" className="px-4 py-1.5 text-right font-semibold">Value</th>
                    <th scope="col" className="px-4 py-1.5 text-right font-semibold">Unrealized</th>
                </tr>
            </thead>
            <tbody>
                {h.lots.map((l, i) => (
                    <tr key={`${l.acquiredOn}-${i}`} className="border-t border-border/40">
                        <td className="py-1.5 pr-4 pl-10 font-mono tabular-nums">{formatDate(l.acquiredOn)}</td>
                        <td className="px-4 py-1.5 text-text-muted">{l.term}</td>
                        <td className="px-4 py-1.5 text-right font-mono tabular-nums">{formatQuantity(l.quantity)}</td>
                        <td className="px-4 py-1.5 text-right font-mono tabular-nums">{formatPrice(l.unitCost, c)}</td>
                        <td className="px-4 py-1.5 text-right font-mono tabular-nums">{formatCurrency(l.cost, c)}</td>
                        <td className="px-4 py-1.5 text-right font-mono tabular-nums">{l.value === null ? '—' : formatCurrency(l.value, c)}</td>
                        <td className={cn('px-4 py-1.5 text-right font-mono tabular-nums', gainClass(l.unrealizedGain, c))}>
                            {l.unrealizedGain === null ? '—' : formatCurrency(l.unrealizedGain, c)}
                        </td>
                    </tr>
                ))}
            </tbody>
        </table>
    );
}
