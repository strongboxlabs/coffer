import type { ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

import { EmptyState } from '@/components/ui/EmptyState';
import { FIELD_LABEL_CLASS, PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import type { PositionDto, RateUnavailable } from '@/lib/types';

import type { AccountView } from '../../../HoldingsPanel';
import { holdingsLoadFailure, useHoldingsQuery } from '../../../holdingsQuery';
import {
    portfolioFigures,
    positionFigures,
    toneClass,
    type Figure,
} from '../../../holdingsFigures';
import { StatGrid } from '../../../phone/StatGrid';
import { NoRateButton } from './NoRate';

// The portfolio summary and the per-security positions on a phone. They read the desktop's
// own query and failure words (`useHoldingsQuery`: one fetch serves the bar, the Holdings
// view and the toggle's count) and the desktop's own figures (`holdingsFigures`: which
// figure reads "no rate", which a dash, which is red), so a number cannot be drawn two
// ways. What is the phone's is the layout: a two-column summary, a full-width toggle, and
// one card per position with a row for each figure.

/** A label as the desktop's holdings view prints it (the field caption: small capitals, muted),
 *  at the phone's 13px: the summary's labels and the column heads its position cards print
 *  beside figures. */
const LABEL_CLASS = cn(FIELD_LABEL_CLASS, PHONE_FIELD_TEXT.label);

/** A figure as the phone draws it: its text, or the "no rate" control. */
function Fig({
    figure,
    onNoRate,
}: {
    figure: Figure;
    onNoRate: (missing: readonly RateUnavailable[]) => void;
}) {
    return 'noRate' in figure
        ? <NoRateButton missing={figure.noRate} onOpen={onNoRate} />
        : <>{figure.text}</>;
}

/**
 * The portfolio summary (Total, Portfolio, Cash, Unrealized) as a two-column grid, and
 * the Activity / Holdings switch as a full-width 44px button under it. The switch names
 * the position count once the read has it, as the desktop's does.
 */
export function PortfolioBarPhone({
    ledgerId,
    accountId,
    view,
    onViewChange,
    onNoRate,
}: {
    ledgerId: string;
    accountId: string;
    view: AccountView;
    onViewChange: (view: AccountView) => void;
    onNoRate: (missing: readonly RateUnavailable[]) => void;
}) {
    const query = useHoldingsQuery(ledgerId, accountId);
    const data = query.data;
    const positionsCount = data?.positions.length;

    let summary: ReactNode = null;
    if (query.isLoading) {
        summary = <span className="py-2 text-sm text-text-muted">Loading portfolio…</span>;
    } else if (query.isError) {
        summary = (
            <span role="alert" className="py-2 text-sm text-state-danger">
                {holdingsLoadFailure(query.error)}
            </span>
        );
    } else if (data !== undefined) {
        const f = portfolioFigures(data.summary, data.currencyCode);
        summary = (
            <StatGrid
                cells={[
                    { label: 'Total', strong: true, value: <Fig figure={f.total} onNoRate={onNoRate} /> },
                    { label: 'Portfolio', value: <Fig figure={f.portfolio} onNoRate={onNoRate} /> },
                    { label: 'Cash', value: <Fig figure={f.cash} onNoRate={onNoRate} /> },
                    {
                        label: 'Unrealized',
                        value: f.unrealized.kind === 'figure' ? (
                            <Fig figure={f.unrealized.figure} onNoRate={onNoRate} />
                        ) : (
                            <span className={cn('flex flex-col', toneClass(f.unrealized.tone))}>
                                <span>{f.unrealized.amount}</span>
                                <span className="text-sm">({f.unrealized.percent})</span>
                            </span>
                        ),
                    },
                ]}
            />
        );
    }

    return (
        <div className="border-b border-border bg-surface-muted px-4">
            {summary}
            <button
                type="button"
                onClick={() => onViewChange(view === 'activity' ? 'holdings' : 'activity')}
                className="mb-2 mt-2.5 flex h-control-44px w-full items-center justify-between gap-1 rounded border border-border bg-surface px-3 text-[0.9375rem] font-medium text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
                {view === 'activity' ? (
                    <>
                        <span>
                            Holdings{positionsCount !== undefined ? ` (${positionsCount})` : ''}
                        </span>
                        <ChevronRight className="size-icon-lg" aria-hidden />
                    </>
                ) : (
                    <span className="flex items-center gap-0.5">
                        <ChevronLeft className="size-icon-lg" aria-hidden />
                        Activity
                    </span>
                )}
            </button>
        </div>
    );
}

/** One figure of a position: its label at the left, the value at the right. */
function PositionRow({
    label,
    tone,
    children,
}: {
    label: string;
    tone?: string;
    children: ReactNode;
}) {
    return (
        <div className="flex items-baseline justify-between gap-4">
            <span className={LABEL_CLASS}>{label}</span>
            <span className={cn('min-w-0 break-words text-right font-mono text-sm tabular-nums', tone)}>
                {children}
            </span>
        </div>
    );
}

function PositionCard({
    position,
    currency,
    onNoRate,
}: {
    position: PositionDto;
    currency: string;
    onNoRate: (missing: readonly RateUnavailable[]) => void;
}) {
    const f = positionFigures(position, currency);
    return (
        <div className="border-b border-border px-4 py-3">
            <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                    <div className="truncate text-base font-medium text-text">{f.title}</div>
                    {f.subtitle !== null ? (
                        <div className="truncate text-sm text-text-muted">{f.subtitle}</div>
                    ) : null}
                </div>
                <div className="flex flex-none flex-col items-end">
                    <span className={LABEL_CLASS}>Current Value</span>
                    <span className="font-mono text-base tabular-nums text-text">
                        {!f.value.foreign
                            ? <Fig figure={f.value.figure} onNoRate={onNoRate} />
                            : <Fig figure={f.value.inAccount} onNoRate={onNoRate} />}
                    </span>
                    {f.value.foreign && f.value.inPrice !== null ? (
                        <span className="font-mono text-[0.8125rem] tabular-nums text-text-muted">
                            {f.value.inPrice}
                        </span>
                    ) : null}
                </div>
            </div>
            <div className="mt-2 flex flex-col gap-1">
                <PositionRow label="Shares">{f.shares}</PositionRow>
                <PositionRow label="Price"><Fig figure={f.price} onNoRate={onNoRate} /></PositionRow>
                <PositionRow label="Cost / Share">{f.costPerShare}</PositionRow>
                <PositionRow label="Cost Basis">{f.costBasis}</PositionRow>
                <PositionRow label="Unrealized" tone={toneClass(f.gain.tone)}>
                    <Fig figure={f.gain.figure} onNoRate={onNoRate} />
                </PositionRow>
                <PositionRow label="% Change" tone={toneClass(f.percent.tone)}>
                    <Fig figure={f.percent.figure} onNoRate={onNoRate} />
                </PositionRow>
            </div>
        </div>
    );
}

/** The Holdings view: one card per position, or the desktop's own empty and failure states. */
export function HoldingsCards({
    ledgerId,
    accountId,
    onNoRate,
}: {
    ledgerId: string;
    accountId: string;
    onNoRate: (missing: readonly RateUnavailable[]) => void;
}) {
    const query = useHoldingsQuery(ledgerId, accountId);
    if (query.isLoading) {
        return <div className="px-4 py-6 text-sm text-text-muted">Loading portfolio…</div>;
    }
    if (query.isError) {
        return (
            <div role="alert" className="px-4 py-6 text-sm text-state-danger">
                {holdingsLoadFailure(query.error)}
            </div>
        );
    }
    const data = query.data;
    if (data === undefined) return null;
    if (data.positions.length === 0) {
        return (
            <EmptyState
                className="m-4"
                message="No holdings yet."
                hint="Add an investment transaction to populate this view."
            />
        );
    }
    return (
        <div>
            {data.positions.map((p) => (
                <PositionCard
                    key={p.securityId}
                    position={p}
                    currency={data.currencyCode}
                    onNoRate={onNoRate}
                />
            ))}
        </div>
    );
}
