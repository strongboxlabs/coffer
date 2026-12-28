import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';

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
import type { ModalPlacement } from '@/components/ui/Modal';
import { errorMessage } from '@/lib/errorMessage';
import { systemCategoryIds } from '@/lib/categoryChip';
import { todayInputValue } from '@/lib/dates';
import { formatCurrency, roundToMinorUnits } from '@/lib/money';
import { useMutation } from '@/lib/mutation';
import { addMonths, monthLabel, todayParts } from '@/lib/calendar';
import { buildAccountPathMap } from '@/lib/accountPath';
import { useLedgerRole } from '@/lib/useLedgerRole';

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
} from './cumulative';
import { usualSpan, type UsualSpan } from './usualSpan';

/** The trailing window the Budget averages over: the server's default, sent
 *  explicitly so the cache key names it. */
export const BUDGET_WINDOW_MONTHS = 3;

/** What a budget cell's version conflict carries as `current` (BudgetTargetCellDto, lane-b's
 *  BudgetTargetConflictReader): read here as far as the dialog's lines need. */
interface BudgetCellCurrent {
    /** Null when the cell holds no target (it reads so while it has no row). */
    amount: number | null;
    currencyCode?: string;
}

export type FillKind = 'copy' | 'average';

/** A fill, as the page held the month when it was asked for. */
interface FillRequest {
    kind: FillKind;
    rows: readonly BudgetCategoryRow[];
    /** The month's reporting currency, which the average is in and the fill stores. */
    currency: string;
    /** The month the fill was asked for, which its answer belongs to whichever month is showing then. */
    monthKey: string;
}

/** What a fill did: posted the targets, or found none to post. */
type FillOutcome =
    | { posted: true; res: FillBudgetTargetsResponse }
    | { posted: false; notice: string };

export interface BudgetMonthOptions {
    /** Where the version-conflict dialog sits: a phone host asks for a sheet. Defaults to centred. */
    conflictPlacement?: ModalPlacement;
}

const monthKeyOf = (year: number, month: number) =>
    `${year.toString().padStart(4, '0')}-${month.toString().padStart(2, '0')}`;

/**
 * Everything the Budget screen reads and does, for the layout that draws it: the month in
 * the URL, the month's progress and the ledger's accounts, the chart's inputs, the target
 * writes and the fills.
 *
 * The design is ADR-0099: there is nothing to configure, because the mark every category
 * is judged against is DERIVED from the trailing months rather than declared. Stored
 * targets are frozen precisely because a person decided them.
 *
 * Every write invalidates the whole month rather than patching the row in place. It
 * reads as heavier than it is (one request, already cached) and it is the only honest
 * option: a typed target changes its ANCESTORS' marks too, per ADR-0099 D1a, and that
 * composition is a tree walk the server does.
 *
 * The status line a write leaves belongs to the month it was written in: it is cleared by
 * every way of showing another month, and a write that answers after the month moved
 * leaves a line no month shows.
 */
export function useBudgetMonth({ conflictPlacement = 'centred' }: BudgetMonthOptions = {}) {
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
            search: isNow ? {} : { month: monthKeyOf(next.year, next.month) },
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

    const monthKey = monthKeyOf(year, month);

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
    const queryClient = useQueryClient();
    // The line a write leaves, with the month it belongs to: only that month shows it.
    const [written, setWritten] = useState<{ monthKey: string; text: string } | null>(null);
    const notice = written !== null && written.monthKey === monthKey ? written.text : null;
    const raise = (forMonth: string, text: string) => setWritten({ monthKey: forMonth, text });
    const clearNotice = () => setWritten(null);
    // A fill waiting on its Replace confirm keeps the rows the person decided on, so the
    // versions it sends are those of the cells the confirm was about (ADR-0126).
    const [pendingFill, setPendingFill] = useState<FillRequest | null>(null);

    // Every window and date of the month, so the home screen's This month, which
    // reads the same month under its own window, is refreshed by the same call.
    const refreshMonth = (forMonth: string) => {
        void queryClient.invalidateQueries({
            queryKey: ['budget-progress', ledgerId, forMonth],
        });
    };

    const conflict = useEntityConflict(conflictPlacement);

    // A cell edit names the version of the cell as the editor OPENED on it (the row's
    // `targetVersion`, 0 when it showed no stored cell), not the row as a later refetch
    // holds it: the typed figure was decided against the old target, and another writer's
    // change in between must conflict, not be overwritten (ADR-0126).
    const targetMut = useMutation({
        mutationFn: ({ categoryId, amount, version: openedAt, monthKey: forMonth }: {
            categoryId: string; amount: number | null; version: number; monthKey: string;
        }) =>
            conflict.guard<void, BudgetCellCurrent>({
                noun: 'budget target',
                action: amount === null ? 'delete' : 'save',
                version: openedAt,
                // A cell with no row is a normal state, not a deletion: a set at version 0
                // creates it, so a first set that lost a race can still be kept.
                absent: amount === null ? undefined : { amount: null },
                send: (version) => amount === null
                    ? deleteBudgetTarget(ledgerId, categoryId, forMonth, version)
                    : setBudgetTarget(ledgerId, { categoryId, month: forMonth, amount, version }),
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
        onSuccess: (_result, vars) => { clearNotice(); refreshMonth(vars.monthKey); },
        // The cell disables the conflicts it can SEE, but the server walks the
        // whole tree and can refuse one the client could not: a conflicting
        // ancestor with no spending of its own is absent from these rows.
        onError: (e, vars) => raise(vars.monthKey, errorMessage(e, 'Could not save that target.')),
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
        mutationFn: async ({ kind, rows, currency, monthKey: forMonth }: FillRequest): Promise<FillOutcome> => {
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
                    entries.map((e) => [budgetCellKey(e.categoryId, forMonth), versionOf(e.categoryId)]),
                );
                return { posted: true, res: await fillBudgetTargets(ledgerId, { month: forMonth, entries, versions }) };
            }
            // The server copies last month's stored targets, each in the amount and
            // currency it was typed in (ADR-0114 D12): copying is not typing, so no
            // converted figure of last month is posted back. A month with no targets
            // applies none and skips none.
            const prev = addMonths(year, month, -1);
            const prevKey = monthKeyOf(prev.year, prev.month);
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
                    .map((r) => [budgetCellKey(r.categoryId, forMonth), versionOf(r.categoryId)]),
            );
            const res = await fillBudgetTargets(ledgerId, { month: forMonth, copyFromMonth: prevKey, versions });
            if (res.applied === 0 && res.skipped.length === 0) {
                return { posted: false, notice: `${monthLabel(prev.year, prev.month)} has no targets to copy.` };
            }
            return { posted: true, res };
        },
        onSuccess: (outcome, request) => {
            if (!outcome.posted) {
                raise(request.monthKey, outcome.notice);
                return;
            }
            const { res } = outcome;
            refreshMonth(request.monthKey);
            // Say what was skipped. Swallowing it is the failure this response
            // shape exists to prevent — one click standing in for thirty typed
            // decisions is the worst place for a silent partial success.
            raise(request.monthKey, res.skipped.length === 0
                ? `Set ${res.applied} target${res.applied === 1 ? '' : 's'}.`
                : `Set ${res.applied}, skipped ${res.skipped.length}: `
                  + res.skipped
                      .map((k) => k.conflictingCategoryName ?? k.status)
                      .slice(0, 3)
                      .join(', ')
                  + (res.skipped.length > 3 ? ' and more' : '')
                  + ' — a target covers everything beneath it.');
        },
        onError: (e, request) => {
            // Cells moved on since the page read them: the fill wrote nothing. Say so, and read the
            // month again so the next press names the cells as they are.
            if (isBulkCellConflict(e)) {
                raise(request.monthKey, bulkCellConflictWords(e as ApiError));
                refreshMonth(request.monthKey);
                return;
            }
            raise(request.monthKey, errorMessage(e, 'Could not fill the targets.'));
        },
    });

    const monthHasTargets = (data?.rows ?? []).some(hasStoredTarget);

    // A month that already holds targets asks first, and keeps the rows it asked about.
    const startFill = (kind: FillKind) => {
        if (!data) return;
        const request: FillRequest = { kind, rows: data.rows, currency: data.currencyCode, monthKey };
        if (monthHasTargets) setPendingFill(request);
        else fillMut.mutate(request);
    };

    // ---- moving between months ---------------------------------------------
    //
    // One path for every way of showing another month (the stepper, This month, Go to
    // the month with spending): a category expanded in one month may not appear in the
    // next, its transactions are another month's, and the status line a write left is
    // that month's.
    const showMonth = (next: { year: number; month: number }) => {
        setMonth(next);
        setExpandedIds(new Set());
        setDetailId(null);
        clearNotice();
    };
    const step = (delta: number) => showMonth(addMonths(year, month, delta));
    const thisMonth = () => showMonth({ year: today.year, month: today.month });
    /** Shows `yyyy-MM`, as the month the API names for the most recent spending. */
    const showMonthKey = (key: string) => showMonth({ year: Number(key.slice(0, 4)), month: Number(key.slice(5, 7)) });
    const isCurrentMonth = year === today.year && month === today.month;

    return {
        ledgerId,
        ledger,
        canEdit,
        year,
        month,
        monthKey,
        isCurrentMonth,
        showMonth,
        showMonthKey,
        step,
        thisMonth,
        progressQuery,
        data,
        accountPaths,
        systemIds,
        chart,
        hot,
        span,
        expandedIds,
        toggleExpanded,
        detailId,
        toggleDetail,
        /** The line a fill or a target write left for the month showing, or null. */
        notice,
        clearNotice,
        /**
         * Writes one cell: `amount` null clears it. `version` is the cell's as the editor OPENED
         * on it (0 for no stored cell), whatever a refetch has brought in since (ADR-0126).
         * `onSuccess` runs when the write was made, or a conflict was settled with Use current.
         */
        setTarget: (categoryId: string, amount: number | null, version: number, callbacks?: { onSuccess?: () => void }) =>
            targetMut.mutate({ categoryId, amount, version, monthKey }, callbacks),
        targetPending: targetMut.isPending,
        fills: {
            start: startFill,
            /** What the Replace confirm is about, or null while none is asked. */
            pendingKind: pendingFill?.kind ?? null,
            confirm: () => {
                const request = pendingFill;
                setPendingFill(null);
                if (request) fillMut.mutate(request);
            },
            cancel: () => setPendingFill(null),
            pending: fillMut.isPending,
        },
        /** Render `conflict.dialog` once, beside whatever shows the month. */
        conflict,
    };
}

export type BudgetMonth = ReturnType<typeof useBudgetMonth>;
