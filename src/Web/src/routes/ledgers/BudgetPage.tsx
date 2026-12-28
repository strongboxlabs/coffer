import { Link } from '@tanstack/react-router';

import { monthLabel } from '@/lib/calendar';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { usePendingButtonProps } from '@/components/ui/pending';
import { Breadcrumb } from '@/components/ui/Breadcrumb';
import { EmptyState } from '@/components/ui/EmptyState';
import { MainArea, MainPane, TopBar } from '@/components/ui/SidebarLayout';
import { Panel, PanelBody, PanelHead } from '@/components/ui/Panel';
import { ExchangeRatesLink, MissingRateNote } from '@/components/ConversionNote';
import { LedgerConversionNote } from '@/components/LedgerConversionNote';
import { RatesFetchedThrough } from '@/components/RatesFetchedThrough';

import { BudgetHero } from './budget/BudgetHero';
import { CategoryRows } from './budget/CategoryRows';
import { bandLabel, fillLabel, unsetLabel } from './budget/usualSpan';
import { useBudgetMonth } from './budget/useBudgetMonth';
import { Money } from './home/Money';

/**
 * `/ledgers/:ledgerId/budget` — spend this month against what is normal.
 *
 * The design is ADR-0099. In short: there is nothing to configure, because the
 * mark every category is judged against is DERIVED from the trailing months
 * rather than declared. Most people never set a budget, and of those who do,
 * most want to notice a month that is out of the ordinary rather than manage
 * spending against a plan — so the screen has to be useful before anyone has
 * typed a number, and this one is.
 *
 * It says "normal", never "budget", because the figure describes history and
 * therefore MOVES when history moves — a backdated receipt, a late feed import,
 * a category merge that rewrites months long past. Stored targets arrive in a
 * later slice and will be frozen precisely because a person decided them; when
 * they do, the Normal column becomes an input and nothing else about this
 * screen changes shape.
 *
 * Expanding a row opens that category's own curve BENEATH it, rather than
 * drawing a sparkline in every row or swapping the hero out. A 150×22 chart
 * has no presence, and shrinking a chart is not the same as designing a small
 * one; taking the hero away, meanwhile, removes the overall picture at the
 * exact moment you start investigating a part of it. One row at a time, opened
 * on purpose, is the only version that keeps both.
 */
export function BudgetPage() {
    const pendingProps = usePendingButtonProps();
    const {
        ledgerId, ledger, canEdit, year, month, monthKey, isCurrentMonth, step, thisMonth, showMonthKey,
        progressQuery, data, accountPaths, systemIds, chart, hot, span,
        expandedIds, toggleExpanded, detailId, toggleDetail, notice, setTarget, targetPending, fills, conflict,
    } = useBudgetMonth();

    return (
        <MainArea>
            <TopBar>
                <Breadcrumb
                    items={[
                        {
                            label: ledger?.name ?? 'Ledger',
                            node: ledger ? (
                                <Link to="/ledgers/$ledgerId" params={{ ledgerId }} className="hover:text-text">
                                    {ledger.name}
                                </Link>
                            ) : (
                                'Ledger'
                            ),
                        },
                        { label: 'Budget' },
                    ]}
                />
            </TopBar>
            <MainPane>
                <div className="mx-auto max-w-5xl space-y-4 p-5">
                    <header className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                            <h1 className="text-xl font-semibold tracking-tight">Budget</h1>
                            <p className="mt-0.5 text-sm text-text-muted">
                                What you spent this month, beside what you usually spend.
                            </p>
                            {/* The one ledger-level note on converted totals (ADR-0114 D7). */}
                            <LedgerConversionNote ledgerId={ledgerId} className="mt-1" />
                        </div>
                        <div className="flex items-center gap-1">
                            <button
                                type="button"
                                onClick={() => step(-1)}
                                aria-label="Previous month"
                                className="h-control-28px rounded border border-border px-2 text-xs hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                            >
                                ‹
                            </button>
                            <span className="min-w-fixed-128px text-center text-sm font-medium tabular-nums">
                                {monthLabel(year, month)}
                            </span>
                            <button
                                type="button"
                                onClick={() => step(1)}
                                aria-label="Next month"
                                className="h-control-28px rounded border border-border px-2 text-xs hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                            >
                                ›
                            </button>
                            <button
                                type="button"
                                onClick={thisMonth}
                                disabled={isCurrentMonth}
                                className="ml-1 h-control-28px rounded border border-border px-2 text-xs hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-40"
                            >
                                This month
                            </button>
                        </div>
                    </header>

                    {progressQuery.isPending ? (
                        <Panel><PanelBody><p className="text-sm text-text-muted">Loading…</p></PanelBody></Panel>
                    ) : progressQuery.isError ? (
                        <Panel><PanelBody>
                            <p role="alert" className="text-sm text-state-danger">
                                Could not load spending for {monthLabel(year, month)}.
                            </p>
                        </PanelBody></Panel>
                    ) : data && data.actualTotal === 0 && data.latestMonthWithSpending ? (
                        // Nothing this month, but there IS data. Say where it is
                        // and offer the jump rather than silently redirecting —
                        // landing somewhere you did not ask for is worse than a
                        // wall of zeroes, but so is the wall.
                        <Panel><PanelBody>
                            <EmptyState
                                message={`Nothing spent in ${monthLabel(year, month)}`}
                                hint={`The most recent month with spending is ${
                                    monthLabel(
                                        Number(data.latestMonthWithSpending.slice(0, 4)),
                                        Number(data.latestMonthWithSpending.slice(5, 7)),
                                    )}.`}
                                action={
                                    <button
                                        type="button"
                                        onClick={() => showMonthKey(data.latestMonthWithSpending!)}
                                        className="h-control-28px rounded border border-border px-3 text-xs font-medium text-accent hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                    >
                                        Go to{' '}
                                        {monthLabel(
                                            Number(data.latestMonthWithSpending.slice(0, 4)),
                                            Number(data.latestMonthWithSpending.slice(5, 7)),
                                        )}
                                    </button>
                                }
                            />
                        </PanelBody></Panel>
                    ) : !data || data.rows.length === 0 ? (
                        <Panel><PanelBody>
                            <EmptyState
                                message={`Nothing spent in ${monthLabel(year, month)}`}
                                hint="Categorised spending shows up here as soon as there is some."
                            />
                        </PanelBody></Panel>
                    ) : (
                        <>
                            <Panel>
                                <PanelHead className="flex items-center justify-between">
                                    <span className="font-medium">All categories</span>
                                    {(chart?.missing.length ?? 0) > 0 || bandLabel(span) === null ? null : (
                                        <span className="text-xs text-text-muted">
                                            {bandLabel(span)}
                                        </span>
                                    )}
                                </PanelHead>
                                <PanelBody>
                                    {chart ? (
                                        <BudgetHero
                                            series={chart.series}
                                            normal={chart.normal}
                                            scheduled={chart.scheduled}
                                            actualTotal={data.actualTotal}
                                            scheduledTotal={data.scheduledTotal}
                                            daysInMonth={data.daysInMonth}
                                            elapsedDays={data.elapsedDays}
                                            ceiling={chart.ceiling}
                                            currency={data.currencyCode}
                                            rateUnavailable={chart.missing}
                                            missingNote={
                                                <MissingRateNote
                                                    missing={chart.missing}
                                                    ratesLink={<ExchangeRatesLink ledgerId={ledgerId} />}
                                                >
                                                    <RatesFetchedThrough ledgerId={ledgerId} missing={chart.missing} />
                                                </MissingRateNote>
                                            }
                                        />
                                    ) : null}
                                </PanelBody>
                            </Panel>

                            <Panel>
                                <PanelHead className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="font-medium">By category</span>
                                    <span className="flex items-center gap-2">
                                        <span className="text-xs text-text-muted">
                                            {unsetLabel(span, monthLabel(year, month))}
                                        </span>
                                        {/* Whole-table, month-scoped actions belong in the
                                            panel head rather than on a row (ADR-0021 Rule 10:
                                            a per-row menu obligates a visible affordance on
                                            every row at all three densities). */}
                                        {canEdit ? (
                                            <>
                                                <button
                                                    type="button"
                                                    {...pendingProps(fills.pending, () => fills.start('copy'))}
                                                    className="h-control-28px rounded border border-border px-2 text-xs hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40 aria-disabled:opacity-40"
                                                >
                                                    Copy last month
                                                </button>
                                                <button
                                                    type="button"
                                                    {...pendingProps(fills.pending, () => fills.start('average'))}
                                                    className="h-control-28px rounded border border-border px-2 text-xs hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40 aria-disabled:opacity-40"
                                                >
                                                    {fillLabel(span)}
                                                </button>
                                            </>
                                        ) : null}
                                    </span>
                                </PanelHead>
                                <PanelBody>
                                    {notice !== null ? (
                                        <p role="status" className="border-b border-border/40 pb-1.5 text-[0.6875rem] text-text-muted">
                                            {notice}
                                        </p>
                                    ) : null}
                                    {/* The hero is an aggregate and can look calm while one
                                        category runs hot and another runs cool, cancelling
                                        out. Saying so in words is cheaper than a chart that
                                        cannot. */}
                                    {hot.length > 0 ? (
                                        <p className="border-b border-border/40 pb-1.5 text-[0.6875rem] text-text-muted">
                                            <span className="font-medium text-state-danger">
                                                {hot.length} {hot.length === 1 ? 'category is' : 'categories are'} over target
                                            </span>
                                            {' — '}
                                            {hot.slice(0, 3).map((r) => accountPaths.get(r.categoryId) ?? r.name).join(', ')}
                                            {hot.length > 3 ? ` and ${hot.length - 3} more` : ''}.
                                        </p>
                                    ) : null}
                                    <CategoryRows
                                        rows={data.rows}
                                        accountPaths={accountPaths}
                                        systemCategoryIds={systemIds}
                                        currency={data.currencyCode}
                                        ledgerId={ledgerId}
                                        monthKey={monthKey}
                                        expandedIds={expandedIds}
                                        onToggle={toggleExpanded}
                                        detailId={detailId}
                                        onToggleDetail={toggleDetail}
                                        onSetTarget={(categoryId, amount, version) => setTarget(categoryId, amount, version)}
                                        saving={targetPending}
                                        canEdit={canEdit}
                                    />
                                    <div className="flex items-center justify-between gap-2 border-t border-border pt-2 text-sm">
                                        <span className="font-medium">Total</span>
                                        {/* A total that needs a missing rate reads "no rate", as on
                                            the hero (ADR-0114 D9). */}
                                        <span className="flex items-baseline gap-3">
                                            <Money amount={data.actualTotal} currency={data.currencyCode} tone="fixed" rateUnavailable={data.rateUnavailable} />
                                            {data.scheduledTotal !== 0 ? (
                                                <span className="text-xs text-text-muted">
                                                    incl. <Money amount={data.scheduledTotal} currency={data.currencyCode} tone="fixed" rateUnavailable={data.rateUnavailable} className="font-normal text-text-muted" /> scheduled
                                                </span>
                                            ) : null}
                                            <span className="font-mono text-xs tabular-nums text-text-muted">
                                                {data.typicalTotal === null && (data.rateUnavailable?.length ?? 0) === 0
                                                    ? 'no history'
                                                    : <>usually <Money amount={data.typicalTotal} currency={data.currencyCode} tone="fixed" rateUnavailable={data.rateUnavailable} className="font-normal text-text-muted" /></>}
                                            </span>
                                        </span>
                                    </div>
                                </PanelBody>
                            </Panel>
                        </>
                    )}
                </div>
            </MainPane>

            {conflict.dialog}

            {/* Confirmed only when the month ALREADY holds targets. ADR-0023
                section E reserves confirmation for destructive content, and one
                click replacing numbers a person typed qualifies; asking on an
                empty month would be a dialog for nothing. */}
            <ConfirmDialog
                open={fills.pendingKind !== null}
                variant="danger"
                title="Replace the targets you have set?"
                body={
                    <>
                        This month already has targets. Filling replaces every one it
                        can with {fills.pendingKind === 'copy' ? "last month's numbers" : 'the average'},
                        and there is no undo.
                    </>
                }
                confirmLabel="Replace"
                isConfirming={fills.pending}
                onConfirm={fills.confirm}
                onCancel={fills.cancel}
            />
        </MainArea>
    );
}
