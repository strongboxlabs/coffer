import type { SegmentedOption } from '@/components/ui/SegmentedControl';
import type { ReportGrouping, ReportKind, ReportSpec } from '@/types/report';

import { ALLOCATION_REPORT_NAME } from '../catalog';
import { GROUPING_LABELS, MEASURE_LABELS } from '../describeSpec';
import { GROUP_LABELS } from '../groupLabel';
import { BUCKETS_BY_KIND, GROUPINGS_BY_KIND } from '../kindSpecs';
import { asOfButtonText } from '../asOfModel';
import { kindsLabel } from '../kindsModel';
import { describeRange } from '../rangeModel';
import {
    COMPARE_LABELS, COMPARE_OFF, DATE_BASIS_LABELS, STACK_OPTIONS, TRANSACTION_SORT_LABELS, VIEW_OPTIONS,
} from '../reportControlLabels';
import { BUCKETS, COMPARES, DATE_BASES, GROUPS, MEASURES, TOP_N, TRANSACTION_SORTS } from '../reportControlOptions';
import {
    PERFORMANCE_INTERVALS, RETURNS_SHOW_OPTIONS, RETURNS_VIEW_OPTIONS,
} from '../investmentControlOptions';
import type { ReportFilterField } from '../useReportFilterModel';
import type { ReportAccountScope } from '../reportFilterOptions';
import { COMPARE_HINT, DAY_PERIOD_HINT, dayPeriodFits, rangeHasStart } from '../reportSpec';

/**
 * What the phone's Settings sheet holds for each report, as data: the controls of the kind in
 * the desktop's order, each with the words it says, the choices it offers (the unavailable
 * ones with the desktop's own reason) and the patch a choice writes. The Settings sheet draws
 * a row per control and the report's settings line prints their words, so the two cannot
 * disagree. Every choice, label and reason is the desktop's own (`reportControlOptions`,
 * `reportControlLabels`, `kindSpecs`, `reportSpec`); nothing is declared twice.
 *
 * The rows are a function of the spec they are given: the sheet hands them its DRAFT, so a
 * range that cannot take Day turns Day off in the Period row before anything is applied.
 */

/** One choice of a choice row. */
export interface ChoiceOption {
    readonly value: string;
    readonly label: string;
    /** The choice cannot be taken now: listed, with `reason` under it. */
    readonly disabled?: boolean;
    readonly reason?: string;
}

interface RowBase {
    readonly id: string;
    /** The control's name, as the desktop captions it. */
    readonly label: string;
    /** What the row says when closed. */
    readonly valueText: string;
    /** What the report's settings line says of it; null when it has nothing to add. */
    readonly words: string | null;
}

/** A control that is one choice from a short list (a `PhoneChoiceSheet`). */
export interface ChoiceRow extends RowBase {
    readonly control: 'choice';
    readonly value: string;
    readonly options: readonly ChoiceOption[];
    /** The whole control does not apply, with the reason (Compare on a range with no start). */
    readonly unavailable?: string;
    readonly patch: (value: string) => Partial<ReportSpec>;
}

/** A control with a sheet of its own. */
export interface SheetRow extends RowBase {
    readonly control: 'range' | 'asOf' | 'benchmark' | 'kinds';
}

/** A tick. */
export interface CheckRow extends RowBase {
    readonly control: 'check';
    readonly checked: boolean;
    readonly patch: (on: boolean) => Partial<ReportSpec>;
}

export type SettingsRow = ChoiceRow | SheetRow | CheckRow;

/** What the rows need to know that the spec does not say. Every field defaults to the common case. */
export interface SettingsContext {
    /** The report has rows to draw: the aggregation offers a chart only then. Default true. */
    hasRows?: boolean;
    /** A chart would mix currencies or lacks a rate: there are no bars to choose. Default false. */
    chartWithheld?: boolean;
    /** Returns: some line has values, so Show (Index or Gain) means something. Default true. */
    anyValues?: boolean;
    /** Returns and Holdings performance: the currency of the line a benchmark is drawn against, when known. */
    seriesCurrency?: string;
    /** Loan schedule: the loans to choose from and their words. */
    loans?: { readonly options: readonly string[]; readonly labels: Readonly<Record<string, string>> };
}

/** The Filter's fields and the accounts it offers, per kind: what each desktop view passes its Filter. */
export interface FilterSetup {
    readonly fields?: readonly ReportFilterField[];
    readonly accountScope?: ReportAccountScope;
}

/** A kind's Filter, or null where the kind has none (the Loan schedule). Absent fields are the aggregation's. */
export function filterSetupOf(kind: ReportKind | undefined): FilterSetup | null {
    switch (kind) {
        case 'net-worth':
        case 'balances':
            return { fields: ['accounts'], accountScope: 'real' };
        case 'allocation':
        case 'returns':
            return { fields: ['accounts'], accountScope: 'brokerages' };
        case 'portfolio':
        case 'investment-income':
        case 'holdings-performance':
            return { fields: ['accounts', 'securities'], accountScope: 'brokerages' };
        case 'gains':
            return { fields: ['accounts', 'securities', 'taxTreatments'], accountScope: 'brokerages' };
        case 'loan-schedule':
            return null;
        case 'transactions':
        case undefined:
            return {};
    }
}

/** A segmented control's options as choices: their labels are the plain words the desktop's bar prints. */
const segmented = <T extends string>(options: readonly SegmentedOption<T>[]): ChoiceOption[] =>
    options.map((o) => ({ value: o.value, label: String(o.label) }));

const labelled = <T extends string>(values: readonly T[], labels?: Readonly<Partial<Record<string, string>>>): ChoiceOption[] =>
    values.map((value) => ({ value, label: labels?.[value] ?? value }));

/** `options` with `unavailable` ones disabled and given their reason; the one that is the value stays takeable, as the desktop's select keeps it. */
function withReasons(
    options: readonly ChoiceOption[],
    value: string,
    unavailable: Readonly<Record<string, string>> | undefined,
): ChoiceOption[] {
    return options.map((o) => {
        const reason = o.value === value ? undefined : unavailable?.[o.value];
        return reason === undefined ? o : { ...o, disabled: true, reason };
    });
}

function choice(
    row: Pick<ChoiceRow, 'id' | 'label' | 'value' | 'patch'> & {
        options: readonly ChoiceOption[];
        unavailable?: string;
        /** The words the settings line says; the value's label by default. */
        words?: (valueLabel: string) => string | null;
    },
): ChoiceRow {
    const valueText = row.options.find((o) => o.value === row.value)?.label ?? row.value;
    return {
        control: 'choice',
        id: row.id,
        label: row.label,
        value: row.value,
        options: row.options,
        unavailable: row.unavailable,
        patch: row.patch,
        valueText,
        words: row.words === undefined ? valueText : row.words(valueText),
    };
}

const rangeRow = (spec: ReportSpec): SheetRow => {
    const text = describeRange(spec);
    return { control: 'range', id: 'range', label: 'Range', valueText: text, words: text };
};

const asOfRow = (spec: ReportSpec): SheetRow => {
    const text = asOfButtonText(spec);
    return { control: 'asOf', id: 'asOf', label: 'As of', valueText: text, words: text };
};

function check(
    id: string, label: string, checked: boolean, patch: (on: boolean) => Partial<ReportSpec>, wordsWhenOn: string | null,
): CheckRow {
    return {
        control: 'check', id, label, checked, patch,
        valueText: checked ? 'On' : 'Off',
        words: checked ? wordsWhenOn : null,
    };
}

const periodRow = (
    spec: ReportSpec, values: readonly string[], withDay: boolean,
): ChoiceRow => choice({
    id: 'period',
    label: 'Period',
    value: spec.bucket,
    options: withReasons(labelled(values), spec.bucket, withDay && !dayPeriodFits(spec) ? { Day: DAY_PERIOD_HINT } : undefined),
    patch: (v) => ({ bucket: v as ReportSpec['bucket'] }),
});

const groupingRow = (spec: ReportSpec, kind: keyof typeof GROUPINGS_BY_KIND): ChoiceRow => choice({
    id: 'grouping',
    label: 'Group by',
    value: spec.grouping ?? GROUPINGS_BY_KIND[kind][0],
    options: labelled(GROUPINGS_BY_KIND[kind], GROUPING_LABELS as Readonly<Record<ReportGrouping, string>>),
    patch: (v) => ({ grouping: v as ReportGrouping }),
});

const dateBasisRow = (spec: ReportSpec): ChoiceRow => choice({
    id: 'dates',
    label: 'Dates',
    value: spec.dateBasis ?? 'Posted',
    options: labelled(DATE_BASES, DATE_BASIS_LABELS),
    // Posted is the default, so it is the absence of a choice.
    patch: (v) => ({ dateBasis: v === 'Posted' ? undefined : (v as ReportSpec['dateBasis']) }),
});

const viewRow = (
    spec: ReportSpec, options: typeof VIEW_OPTIONS, fallback: 'table' | 'chart',
): ChoiceRow => choice({
    id: 'view',
    label: 'View',
    value: spec.view ?? fallback,
    options: segmented(options),
    patch: (v) => ({ view: v as ReportSpec['view'] }),
    // A chart says so on the line; the table is what every report opens as.
    words: (text) => (text === 'Chart' ? text : null),
});

/**
 * The controls of `kind` in the desktop's order (its first row, then the second row's drawing
 * controls), read from `spec`. A control the desktop hides in this state (Bars on a table, Show
 * on a table, the Benchmark on the Gain chart) is not listed.
 */
export function reportSettingsRows(
    kind: ReportKind | undefined,
    spec: ReportSpec,
    ctx: SettingsContext = {},
): SettingsRow[] {
    const hasRows = ctx.hasRows ?? true;
    const chartWithheld = ctx.chartWithheld ?? false;
    switch (kind) {
        case undefined: {
            const chart = spec.view === 'chart';
            const compareReason = rangeHasStart(spec) ? undefined : COMPARE_HINT;
            const rows: SettingsRow[] = [
                choice({
                    id: 'measure', label: 'Measure', value: spec.measure,
                    options: labelled(MEASURES, MEASURE_LABELS),
                    patch: (v) => ({ measure: v as ReportSpec['measure'] }),
                }),
                choice({
                    id: 'groupBy', label: 'Group by', value: spec.groupBy,
                    options: labelled(GROUPS, GROUP_LABELS),
                    patch: (v) => ({ groupBy: v as ReportSpec['groupBy'] }),
                }),
                periodRow(spec, BUCKETS, true),
                rangeRow(spec),
                choice({
                    id: 'compare', label: 'Compare', value: spec.compare ?? COMPARE_OFF,
                    // The whole control is unavailable on a range with no start: every
                    // comparison is listed with the reason, and Off stays.
                    options: withReasons(
                        labelled(COMPARES, COMPARE_LABELS),
                        spec.compare ?? COMPARE_OFF,
                        compareReason === undefined ? undefined : { PreviousPeriod: compareReason, PreviousYear: compareReason },
                    ),
                    unavailable: compareReason,
                    patch: (v) => ({ compare: v === COMPARE_OFF ? undefined : (v as ReportSpec['compare']) }),
                    // Off says nothing on the line.
                    words: (text) => (spec.compare === undefined ? null : text),
                }),
                dateBasisRow(spec),
                choice({
                    id: 'show', label: 'Show', value: spec.topN === undefined ? 'all' : String(spec.topN),
                    options: TOP_N.map((t) => ({ value: t.value, label: t.label })),
                    patch: (v) => ({ topN: TOP_N.find((t) => t.value === v)?.n }),
                    words: (text) => (spec.topN === undefined ? null : text),
                }),
            ];
            // On a chart with nothing to draw the toggle stays, so the table is always one tap away.
            if (hasRows || chart) rows.push(viewRow(spec, VIEW_OPTIONS, 'table'));
            if (chart && spec.bucket !== 'None' && hasRows && !chartWithheld) {
                rows.push(choice({
                    id: 'bars', label: 'Bars', value: spec.chartStack ?? 'stacked',
                    options: segmented(STACK_OPTIONS),
                    patch: (v) => ({ chartStack: v as ReportSpec['chartStack'] }),
                    words: (text) => (spec.chartStack === 'grouped' ? text : null),
                }));
            }
            if (spec.groupBy === 'Category' && !chart) {
                rows.push(check('rollup', 'Roll up', spec.rollup ?? false, (on) => ({ rollup: on }), 'Roll up'));
            }
            return rows;
        }
        case 'transactions':
            return [
                rangeRow(spec),
                dateBasisRow(spec),
                {
                    control: 'kinds', id: 'kinds', label: 'Kinds', valueText: kindsLabel(spec.kinds),
                    // All is the absence of a choice, and says nothing on the line.
                    words: spec.kinds === undefined ? null : kindsLabel(spec.kinds),
                },
                choice({
                    id: 'sort', label: 'Sort', value: `${spec.sortBy ?? 'Date'}:${spec.sortDir ?? 'desc'}`,
                    options: labelled(TRANSACTION_SORTS, TRANSACTION_SORT_LABELS),
                    patch: (v) => {
                        const [by, dir] = v.split(':') as [ReportSpec['sortBy'], ReportSpec['sortDir']];
                        return { sortBy: by, sortDir: dir };
                    },
                }),
            ];
        case 'net-worth':
            return [
                periodRow(spec, BUCKETS_BY_KIND['net-worth'], true),
                rangeRow(spec),
                viewRow(spec, VIEW_OPTIONS, 'table'),
            ];
        case 'balances':
            return [asOfRow(spec), groupingRow(spec, 'balances')];
        case 'portfolio':
            return [asOfRow(spec), groupingRow(spec, 'portfolio')];
        case 'allocation':
            return [asOfRow(spec), groupingRow(spec, 'allocation'), viewRow(spec, VIEW_OPTIONS, 'table')];
        case 'gains':
            return [rangeRow(spec), groupingRow(spec, 'gains'), periodRow(spec, BUCKETS_BY_KIND.gains, false)];
        case 'investment-income':
            return [
                rangeRow(spec),
                groupingRow(spec, 'investment-income'),
                periodRow(spec, BUCKETS_BY_KIND['investment-income'], false),
                viewRow(spec, VIEW_OPTIONS, 'table'),
            ];
        case 'returns': {
            const chart = spec.view !== 'table';
            const show = spec.returnsShow ?? 'index';
            const rows: SettingsRow[] = [
                periodRow(spec, PERFORMANCE_INTERVALS, false),
                rangeRow(spec),
            ];
            // Hidden on Gain, as Show hides in Table; the pick stays in the spec.
            if (!(chart && show === 'gain')) rows.push(benchmarkRow(spec));
            rows.push(viewRow(spec, RETURNS_VIEW_OPTIONS, 'chart'));
            if (chart && (ctx.anyValues ?? true)) {
                rows.push(choice({
                    id: 'returnsShow', label: 'Show', value: show,
                    options: segmented(RETURNS_SHOW_OPTIONS),
                    patch: (v) => ({ returnsShow: v as ReportSpec['returnsShow'] }),
                    words: (text) => (show === 'gain' ? text : null),
                }));
            }
            rows.push(check(
                'showEachAccount', 'Show each account', spec.showEachAccount === true,
                (on) => ({ showEachAccount: on }), 'Show each account',
            ));
            return rows;
        }
        case 'holdings-performance':
            return [
                periodRow(spec, PERFORMANCE_INTERVALS, false),
                rangeRow(spec),
                benchmarkRow(spec),
                // A saved filter, answered by the server: unticked writes showInactive=false,
                // ticked removes the key (shown is the default, never stored).
                check(
                    'showInactive', 'Show inactive securities', spec.showInactive !== false,
                    (on) => ({ showInactive: on ? undefined : false }), null,
                ),
            ];
        case 'loan-schedule': {
            const loans = ctx.loans;
            if (loans === undefined || loans.options.length === 0) return [];
            const value = spec.loanAccountId ?? loans.options[0]!;
            return [choice({
                id: 'loan', label: 'Loan', value,
                options: loans.options.map((id) => ({ value: id, label: loans.labels[id] ?? id })),
                patch: (v) => ({ loanAccountId: v }),
            })];
        }
    }
}

function benchmarkRow(spec: ReportSpec): SheetRow {
    return {
        control: 'benchmark', id: 'benchmark', label: 'Benchmark',
        valueText: spec.benchmark ?? 'None',
        words: spec.benchmark === undefined || spec.benchmark === null ? null : `Benchmark: ${spec.benchmark}`,
    };
}

/** The report's settings line: the controls' words in their order ("Expenses · Category · Month · Last 12 months · Posted"). */
export function settingsLineOf(rows: readonly SettingsRow[]): string {
    return rows.map((r) => r.words).filter((w): w is string => w !== null && w !== '').join(' · ');
}

/** A Settings sheet's Done applies only what differs from the spec in force: the keys whose value changed. */
export function changedPatch(spec: ReportSpec, staged: Partial<ReportSpec>): Partial<ReportSpec> {
    const out: Partial<ReportSpec> = {};
    for (const key of Object.keys(staged) as (keyof ReportSpec)[]) {
        if (JSON.stringify(staged[key]) !== JSON.stringify(spec[key])) {
            (out as Record<string, unknown>)[key] = staged[key];
        }
    }
    return out;
}

/** What a kind's report calls itself when no saved report is loaded: the crumb's last word. */
export function defaultReportName(kind: ReportKind | undefined): string {
    return DEFAULT_NAMES[kind ?? 'aggregation'];
}

const DEFAULT_NAMES: Readonly<Record<ReportKind | 'aggregation', string>> = {
    aggregation: 'Income and Expenses',
    transactions: 'Transactions',
    returns: 'Returns',
    'net-worth': 'Net worth',
    balances: 'Account balances',
    portfolio: 'Portfolio',
    allocation: ALLOCATION_REPORT_NAME,
    gains: 'Capital gains',
    'investment-income': 'Investment income',
    'holdings-performance': 'Holdings performance',
    'loan-schedule': 'Loan schedule',
};
