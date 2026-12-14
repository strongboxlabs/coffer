import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/lib/mutation';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';

import {
    ApiError,
    deleteBudgetTarget,
    fetchAccounts,
    fetchBudgetProgress,
    fetchVisibleLedgers,
    fillBudgetTargets,
    setBudgetTarget,
    type FillBudgetTargetsResponse,
} from '@/lib/api';
import type { BudgetCategoryRow } from '@/lib/types';
import { budgetCellKey, bulkCellConflictWords, isBulkCellConflict } from '@/lib/api/entityVersion';
import { useEntityConflict } from '@/components/conflict/useEntityConflict';
import { pushDiff, sameNumber, type ConflictLine } from '@/components/conflict/conflictLines';
import { errorMessage } from '@/lib/errorMessage';
import { systemCategoryIds } from '@/lib/categoryChip';
import { todayInputValue } from '@/lib/dates';
import { formatCurrency, roundToMinorUnits } from '@/lib/money';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { usePendingButtonProps } from '@/components/ui/pending';
import { addMonths, monthLabel, todayParts } from '@/lib/calendar';
import { buildAccountPathMap } from '@/lib/accountPath';
import { Breadcrumb } from '@/components/ui/Breadcrumb';
import { EmptyState } from '@/components/ui/EmptyState';
import { useLedgerRole } from '@/lib/useLedgerRole';
import { MainArea, MainPane, TopBar } from '@/components/ui/SidebarLayout';
import { Panel, PanelBody, PanelHead } from '@/components/ui/Panel';
import { ExchangeRatesLink, MissingRateNote } from '@/components/ConversionNote';
import { LedgerConversionNote } from '@/components/LedgerConversionNote';
import { RatesFetchedThrough } from '@/components/RatesFetchedThrough';

import { BudgetHero } from './budget/BudgetHero';
import { CategoryRows } from './budget/CategoryRows';
import {
    budgetRateUnavailable,
    ceilingFromRows,
    cumulative,
    hasStoredTarget,
    overspentRows,
    rootRows,
    scheduledByDay,
    usualByDay,
    valuedCells,
} from './budget/cumulative';
import { bandLabel, fillLabel, unsetLabel, usualSpan, type UsualSpan } from './budget/usualSpan';
import { Money } from './home/Money';

/** The trailing window this page averages over: the server's default, sent
 *  explicitly so the cache key names it. */
const BUDGET_WINDOW_MONTHS = 3;

/** What a budget cell's version conflict carries as `current` (BudgetTargetCellDto, lane-b's
 *  BudgetTargetConflictReader): read here as far as the dialog's lines need. */
interface BudgetCellCurrent {
    /** Null when the cell holds no target (it reads so while it has no row). */
    amount: number | null;
    currencyCode?: string;
}

/** A fill, as the page held the month when it was asked for. */
interface FillRequest {
    kind: 'copy' | 'average';
    rows: readonly BudgetCategoryRow[];
    /** The month's reporting currency, which the average is in and the fill stores. */
    currency: string;
}

/** What a fill did: posted the targets, or found none to post. */
type FillOutcome =
    | { posted: true; res: FillBudgetTargetsResponse }
    | { posted: false; notice: string };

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
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    // A viewer reads every figure and sets no target (the API refuses a viewer's
    // writes): no fill, no copy, and each mark read-only.
    const { canEdit } = useLedgerRole(ledgerId);
    const today = todayParts();

    // The month is a URL search param, so the page is linkable and survives a
    // round trip to a register and back. Absent means this month.
    const search = useSearch({ strict: false }) as { month?: string };
    const navigate = useNavigate();
    const { year, month } = (() => {
        const m = search.month;
        if (m === undefined) return { year: today.year, month: today.month };
        return { year: Number(m.slice(0, 4)), month: Number(m.slice(5, 7)) };
    })();

    const setMonth = (next: { year: number; month: number }) => {
        const isNow = next.year === today.year && next.month === today.month;
        void navigate({
            to: '/ledgers/$ledgerId/budget',
            params: { ledgerId },
            // The current month drops the param rather than spelling itself
            // out, so the bare path stays the canonical URL for "now".
            search: isNow
                ? {}
                : { month: `${next.year.toString().padStart(4, '0')}-${next.month.toString().padStart(2, '0')}` },
            replace: true,
        });
    };
    // A SET, not one id: rows nest now, so auto-collapse would mean opening a
    // child closes its own parent.
    const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(new Set());
    const toggleExpanded = (categoryId: string) => setExpandedIds((prev) => {
        const next = new Set(prev);
        if (!next.delete(categoryId)) next.add(categoryId);
        return next;
    });

    // Which row's TRANSACTIONS are open — one at a time, and separate from the
    // tree's expansion state. The panel is the expensive thing on this screen
    // (a row is ~29px, a panel several times that), so letting several stack up
    // is what buried the table in the first place.
    const [detailId, setDetailId] = useState<string | null>(null);
    const toggleDetail = (categoryId: string) =>
        setDetailId((prev) => (prev === categoryId ? null : categoryId));

    const monthKey = `${year.toString().padStart(4, '0')}-${month.toString().padStart(2, '0')}`;

    const ledgersQuery = useQuery({ queryKey: ['ledgers'], queryFn: fetchVisibleLedgers });
    const ledger = ledgersQuery.data?.find((l) => l.id === ledgerId);

    // Keyed by the user's local date too: it splits the month's scheduled rows off
    // and places "day D of N", so the answer changes when the date does. The home
    // screen's This month reads the same key for the same month and window.
    const localToday = todayInputValue();
    const progressQuery = useQuery({
        queryKey: ['budget-progress', ledgerId, monthKey, BUDGET_WINDOW_MONTHS, localToday],
        queryFn: () => fetchBudgetProgress(ledgerId, monthKey, BUDGET_WINDOW_MONTHS),
    });
    // Every figure is in the month's own currencyCode, and none is drawn before
    // the month has loaded.
    const data = progressQuery.data;

    // Category names alone are ambiguous — a ledger can carry same-named
    // leaves under different parents, and a bare leaf
    // name makes them indistinguishable rows. The app already builds full
    // paths for exactly this; not using them was the omission.
    const accountsQuery = useQuery({
        queryKey: ['accounts', ledgerId],
        queryFn: () => fetchAccounts(ledgerId),
        staleTime: 60_000,
    });
    // The ledger's Uncategorized, whose dot is always neutral.
    const systemIds = useMemo(() => systemCategoryIds(accountsQuery.data), [accountsQuery.data]);
    const accountPaths = useMemo(
        () => buildAccountPathMap(accountsQuery.data ?? []),
        [accountsQuery.data],
    );

    // The hero is ALWAYS the whole month. Swapping it for the selected category
    // would take the overall picture away at the exact moment you start
    // investigating a part of it. A category's own curve opens inside its row
    // instead.
    const chart = useMemo(() => {
        if (!data) return null;
        const missing = budgetRateUnavailable(data);
        const actual = valuedCells(data.dailyActual);
        const usual = valuedCells(data.dailyNormal);
        // A month with a missing rate draws no curve (ADR-0114 D9): the hero reads
        // `missing` and none of the series below.
        const drawable = missing.length === 0 && actual !== null && usual !== null;
        return {
            missing,
            series: drawable ? cumulative(actual, data.daysInMonth) : [],
            // The baseline the band is drawn around; the hero's projection reads the same one.
            normal: drawable ? usualByDay(usual, data.daysInMonth) : [],
            // Rows dated after today, each on its own day: the projection never lets
            // the month fall below them (ADR-0109 D10).
            scheduled: drawable
                ? scheduledByDay(actual, data.daysInMonth, data.elapsedDays)
                : { debits: [], credits: [] },
            // The SUM of the table's marks, so the hero and the table can
            // never disagree about the same month.
            ceiling: ceilingFromRows(data.rows),
        };
    }, [data]);

    const hot = useMemo(() => (data ? overspentRows(data.rows, data.currencyCode) : []), [data]);

    // What the usual figures average over, for every caption that names the window:
    // fewer months, or the months since a day, for a ledger younger than it. Read
    // only once the month has loaded.
    const span: UsualSpan = data ? usualSpan(data) : { kind: 'months', months: BUDGET_WINDOW_MONTHS };

    // ---- writing targets -------------------------------------------------
    //
    // Every write invalidates the whole month rather than patching the row in
    // place. It reads as heavier than it is (one request, already cached) and
    // it is the only honest option: a typed target changes its ANCESTORS' marks
    // too, per ADR-0099 D1a, and that composition is a tree walk the server
    // does. Patching one row locally would leave the parent's tick and the
    // hero's ceiling stale until something else refetched.
    const queryClient = useQueryClient();
    const [notice, setNotice] = useState<string | null>(null);
    // A fill waiting on its Replace confirm keeps the rows the person decided on, so the
    // versions it sends are those of the cells the confirm was about (ADR-0126).
    const [pendingFill, setPendingFill] = useState<FillRequest | null>(null);

    // Every window and date of the month, so the home screen's This month, which
    // reads the same month under its own window, is refreshed by the same call.
    const refreshMonth = () => {
        void queryClient.invalidateQueries({
            queryKey: ['budget-progress', ledgerId, monthKey],
        });
    };

    const conflict = useEntityConflict();

    // A cell edit names the version of the cell as the editor OPENED on it (the row's
    // `targetVersion`, 0 when it showed no stored cell), not the row as a later refetch
    // holds it: the typed figure was decided against the old target, and another writer's
    // change in between must conflict, not be overwritten (ADR-0126).
    const targetMut = useMutation({
        mutationFn: ({ categoryId, amount, version: openedAt }: {
            categoryId: string; amount: number | null; version: number;
        }) =>
            conflict.guard<void, BudgetCellCurrent>({
                noun: 'budget target',
                action: amount === null ? 'delete' : 'save',
                version: openedAt,
                // A cell with no row is a normal state, not a deletion: a set at version 0
                // creates it, so a first set that lost a race can still be kept.
                absent: amount === null ? undefined : { amount: null },
                send: (version) => amount === null
                    ? deleteBudgetTarget(ledgerId, categoryId, monthKey, version)
                    : setBudgetTarget(ledgerId, { categoryId, month: monthKey, amount, version }),
                lines: amount === null ? undefined : (current) => {
                    const out: ConflictLine[] = [];
                    // A typed target is stored in the reporting currency; the cell it meets
                    // may be in another (a copied one), so each figure is printed in its own
                    // currency and compared only with one of the same.
                    const mineCode = data?.currencyCode ?? 'USD';
                    const currentCode = current.currencyCode ?? mineCode;
                    const mine = formatCurrency(amount, mineCode);
                    if (current.amount === null) {
                        pushDiff(out, 'Target amount', mine, '');
                    } else if (currentCode !== mineCode || !sameNumber(amount, current.amount)) {
                        pushDiff(out, 'Target amount', mine, formatCurrency(current.amount, currentCode));
                    }
                    return out;
                },
            }),
        // Use current abandons the edit: the month is read again, so the row shows the cell as it is.
        onSuccess: () => { setNotice(null); refreshMonth(); },
        // The cell disables the conflicts it can SEE, but the server walks the
        // whole tree and can refuse one the client could not: a conflicting
        // ancestor with no spending of its own is absent from these rows.
        onError: (e) => setNotice(errorMessage(e, 'Could not save that target.')),
    });

    // One fill is one mutation, so the fill buttons and the Replace confirm are
    // pending from the press until the fill has answered, and a press made
    // meanwhile posts no fill of its own.
    //
    // Fill from average proposes ROOTS only, matching what the table renders.
    // Proposing every row would ask the server to write a parent and its child
    // in one batch, which D1a forbids — it would skip half of them and report a
    // conflict the user never made. Copy last month proposes nothing: the server
    // copies what that month stores.
    const fillMut = useMutation({
        mutationFn: async ({ kind, rows, currency }: FillRequest): Promise<FillOutcome> => {
            // The target month's rows at the moment of the press, not at render.
            const targetRows = rows;
            const versionOf = (categoryId: string): number =>
                targetRows.find((r) => r.categoryId === categoryId)?.targetVersion ?? 0;
            if (kind === 'average') {
                // The average is built from converted transactions, so it is in the
                // reporting currency; each is a figure the app computes, rounded once at
                // that currency's places, half away from zero (ADR-0114 D12, D15).
                const entries = rootRows(targetRows)
                    .filter((r) => r.typical !== null)
                    .map((r) => ({ categoryId: r.categoryId, amount: roundToMinorUnits(r.typical!, currency) }));
                // Exactly the cells this fill writes, each at the version the row shows.
                const versions = Object.fromEntries(
                    entries.map((e) => [budgetCellKey(e.categoryId, monthKey), versionOf(e.categoryId)]),
                );
                return { posted: true, res: await fillBudgetTargets(ledgerId, { month: monthKey, entries, versions }) };
            }
            // The server copies last month's stored targets, each in the amount and
            // currency it was typed in (ADR-0114 D12): copying is not typing, so no
            // converted figure of last month is posted back. A month with no targets
            // applies none and skips none.
            const prev = addMonths(year, month, -1);
            const prevKey = `${prev.year.toString().padStart(4, '0')}-${prev.month.toString().padStart(2, '0')}`;
            // The server writes one cell per category that has a stored target in the SOURCE
            // month, so the fill names those cells of THIS month and no others. The source
            // month is read now, not taken from a cache that may be a screen old.
            const source = await queryClient.fetchQuery({
                queryKey: ['budget-progress', ledgerId, prevKey, BUDGET_WINDOW_MONTHS, localToday],
                queryFn: () => fetchBudgetProgress(ledgerId, prevKey, BUDGET_WINDOW_MONTHS),
                staleTime: 0,
            });
            const versions = Object.fromEntries(
                source.rows
                    .filter(hasStoredTarget)
                    .map((r) => [budgetCellKey(r.categoryId, monthKey), versionOf(r.categoryId)]),
            );
            const res = await fillBudgetTargets(ledgerId, { month: monthKey, copyFromMonth: prevKey, versions });
            if (res.applied === 0 && res.skipped.length === 0) {
                return { posted: false, notice: `${monthLabel(prev.year, prev.month)} has no targets to copy.` };
            }
            return { posted: true, res };
        },
        onSuccess: (outcome) => {
            if (!outcome.posted) {
                setNotice(outcome.notice);
                return;
            }
            const { res } = outcome;
            refreshMonth();
            // Say what was skipped. Swallowing it is the failure this response
            // shape exists to prevent — one click standing in for thirty typed
            // decisions is the worst place for a silent partial success.
            setNotice(res.skipped.length === 0
                ? `Set ${res.applied} target${res.applied === 1 ? '' : 's'}.`
                : `Set ${res.applied}, skipped ${res.skipped.length}: `
                  + res.skipped
                      .map((k) => k.conflictingCategoryName ?? k.status)
                      .slice(0, 3)
                      .join(', ')
                  + (res.skipped.length > 3 ? ' and more' : '')
                  + ' — a target covers everything beneath it.');
        },
        onError: (e) => {
            // Cells moved on since the page read them: the fill wrote nothing. Say so, and read the
            // month again so the next press names the cells as they are.
            if (isBulkCellConflict(e)) {
                setNotice(bulkCellConflictWords(e as ApiError));
                refreshMonth();
                return;
            }
            setNotice(errorMessage(e, 'Could not fill the targets.'));
        },
    });

    const monthHasTargets = (data?.rows ?? []).some(hasStoredTarget);

    // A month that already holds targets asks first, and keeps the rows it asked about.
    const startFill = (kind: 'copy' | 'average') => {
        if (!data) return;
        const request: FillRequest = { kind, rows: data.rows, currency: data.currencyCode };
        if (monthHasTargets) setPendingFill(request);
        else fillMut.mutate(request);
    };

    const step = (delta: number) => {
        setMonth(addMonths(year, month, delta));
        // A category expanded in one month may not appear in the next.
        setExpandedIds(new Set());
        setDetailId(null);
    };
    const isCurrentMonth = year === today.year && month === today.month;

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
                                onClick={() => {
                                    setMonth({ year: today.year, month: today.month });
                                    setExpandedIds(new Set());
        setDetailId(null);
                                }}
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
                                        onClick={() => {
                                            const m = data.latestMonthWithSpending!;
                                            setMonth({
                                                year: Number(m.slice(0, 4)),
                                                month: Number(m.slice(5, 7)),
                                            });
                                            setExpandedIds(new Set());
                                            setDetailId(null);
        setDetailId(null);
                                        }}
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
                                                    {...pendingProps(fillMut.isPending, () => startFill('copy'))}
                                                    className="h-control-28px rounded border border-border px-2 text-xs hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40 aria-disabled:opacity-40"
                                                >
                                                    Copy last month
                                                </button>
                                                <button
                                                    type="button"
                                                    {...pendingProps(fillMut.isPending, () => startFill('average'))}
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
                                        onSetTarget={(categoryId, amount, version) =>
                                            targetMut.mutate({ categoryId, amount, version })}
                                        saving={targetMut.isPending}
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
                open={pendingFill !== null}
                variant="danger"
                title="Replace the targets you have set?"
                body={
                    <>
                        This month already has targets. Filling replaces every one it
                        can with {pendingFill?.kind === 'copy' ? "last month's numbers" : 'the average'},
                        and there is no undo.
                    </>
                }
                confirmLabel="Replace"
                isConfirming={fillMut.isPending}
                onConfirm={() => { const request = pendingFill; setPendingFill(null); if (request) fillMut.mutate(request); }}
                onCancel={() => setPendingFill(null)}
            />
        </MainArea>
    );
}
