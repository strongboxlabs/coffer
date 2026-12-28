import { DEFAULT_GROUPING } from '@/lib/api';
import { todayInputValue } from '@/lib/dates';
import type {
    ReportGrouping, ReportKind, ReportMeasure, ReportSpec, ReportTaxTreatment, ReportTimeBucket, ReportTransactionKind,
} from '@/types/report';

import { asOfPhrase } from './asOf';
import { GROUP_LABELS, PATH_SEPARATOR } from './groupLabel';
import { rangeInSentence } from './rangeWords';
import {
    amountText, inTreatmentOrder, namers, resolveIds, type ResolvedIds, type SpecNames,
} from './reportFilters';

/**
 * The UI says EXPENSES; the API enum says Spending.
 *
 * One word per thing, and the rest of the app already chose: category kinds
 * are expense/income on the Categories screen, in the importer and in the
 * database. "Spending" appeared only here, so a reader met two names for one
 * idea on a single screen — the section header said one and the card said the
 * other. The enum is a contract and is left alone; this is the label.
 */
export const MEASURE_LABELS: Readonly<Record<ReportMeasure, string>> = {
    Spending: 'Expenses',
    Income: 'Income',
    // "Both", not "Net" and not "All".
    //
    // "All" would overclaim: this report only ever reads CATEGORY postings, so
    // every account-to-account transfer is excluded by construction, and a
    // measure called All promises otherwise. "Net" is true of the TOTAL and
    // false of every row — a Groceries row is not netted against anything, it
    // is groceries shown negative. "Both" says which of the two kinds are
    // included, which is the only thing the measure actually decides, and it
    // reads as the union of the two options above it.
    Net: 'Both',
};

/**
 * The period bucket as an adverb. A word per bucket rather than the enum with
 * "ly" added, which made a daily report read "dayly".
 */
const BUCKET_WORDS: Readonly<Record<Exclude<ReportTimeBucket, 'None'>, string>> = {
    Day: 'daily',
    Month: 'monthly',
    Quarter: 'quarterly',
    Year: 'yearly',
};

/** "A or B", and "A, B or C": the values of one filter, any of which matches. */
function anyOf(values: readonly string[]): string {
    if (values.length <= 1) return values.join('');
    return `${values.slice(0, -1).join(', ')} or ${values[values.length - 1]}`;
}

/** A thing a list filter can name, in the words its phrase needs. */
interface Noun {
    readonly a: string;
    readonly one: string;
    readonly many: string;
}

const ACCOUNT: Noun = { a: 'an', one: 'account', many: 'accounts' };
const CATEGORY: Noun = { a: 'a', one: 'category', many: 'categories' };
const TAG: Noun = { a: 'a', one: 'tag', many: 'tags' };

/**
 * A list filter on ids, as a phrase: "from Account A or Account B".
 *
 * An id the ledger no longer has is said as one ("in Category A or a category that
 * no longer exists"), and a filter of nothing but those says it is filtered on
 * what is gone, so the reader is told why nothing matches. Before the names arrive
 * the filter is still applied, so it is still said, without names.
 */
function idPhrase(resolved: ResolvedIds | null, lead: string, noun: Noun): string | null {
    if (resolved === null) return null;
    if (resolved.state === 'unread') {
        return resolved.count === 1 ? `filtered on ${noun.a} ${noun.one}` : `filtered on ${resolved.count} ${noun.many}`;
    }
    const gone = resolved.gone === 0 ? null
        : resolved.gone === 1 ? `${noun.a} ${noun.one} that no longer exists`
        : `${resolved.gone} ${noun.many} that no longer exist`;
    if (resolved.names.length === 0) return `filtered on ${gone}`;
    return `${lead} ${anyOf(gone === null ? resolved.names : [...resolved.names, gone])}`;
}

/**
 * What a spec's filters narrow it to, one phrase each, in the order the describer
 * says them: the categories, the accounts, the payees, the tags, the amount, the
 * text and the cleared status. Shared by every report the filters apply to.
 *
 * A category reads by its whole path joined by the register's slash ("in Parent/Child"),
 * as the chips, the table and the drill panel name it.
 */
export function describeFilters(spec: ReportSpec, names: SpecNames): string[] {
    const look = namers(names);
    const parts: (string | null)[] = [
        idPhrase(resolveIds(spec.categoryIds, look.categoryPath && ((id) => look.categoryPath!(id)?.join(PATH_SEPARATOR))), 'in', CATEGORY),
        idPhrase(resolveIds(spec.accountIds, look.account), 'from', ACCOUNT),
    ];

    const payees = spec.payees ?? [];
    if (payees.length > 0) parts.push(`payee ${anyOf(spec.noPayee ? [...payees, 'no payee'] : payees)}`);
    else if (spec.noPayee) parts.push('no payee');

    const tags = idPhrase(resolveIds(spec.tagIds, look.tag), 'tagged', TAG);
    if (tags !== null) parts.push(spec.untagged ? `${tags} or untagged` : tags);
    else if (spec.untagged) parts.push('untagged');

    const cur = names.amountCurrency;
    if (spec.minAmount !== undefined && spec.maxAmount !== undefined) {
        parts.push(`amount ${amountText(spec.minAmount, cur)} to ${amountText(spec.maxAmount, cur)}`);
    } else if (spec.minAmount !== undefined) {
        parts.push(`amount ${amountText(spec.minAmount, cur)} or more`);
    } else if (spec.maxAmount !== undefined) {
        parts.push(`amount up to ${amountText(spec.maxAmount, cur)}`);
    }

    if (spec.text) parts.push(`matching "${spec.text}"`);
    if (spec.cleared) parts.push(spec.cleared === 'Cleared' ? 'cleared' : 'not cleared');
    return parts.filter((p): p is string => p !== null);
}

/** The comparison, as the describer ends with it: the words of the Compare control. */
const COMPARE_WORDS: Readonly<Record<NonNullable<ReportSpec['compare']>, string>> = {
    PreviousPeriod: 'vs previous period',
    PreviousYear: 'vs previous year',
};

/** The range, then what it is read by when that is not the posted date (ADR-0116). */
function rangeParts(spec: ReportSpec): string[] {
    const parts = [rangeInSentence(spec)];
    if (spec.dateBasis === 'Tax') parts.push('by tax date');
    return parts;
}

/**
 * What an aggregation spec asks, in the words the report's controls use: the
 * view's subtitle and a saved report's card both say it with this, so one
 * report reads the same wherever it is described. A report of its own kind has its
 * own (describeKindSpec): it has no measure or group-by to name.
 *
 * The filters come straight after what is counted, because they narrow it: on a
 * card, which cuts the line short, it is the range that is cut, never the fact
 * that the figures are one account's. The comparison and the date basis close it,
 * after the range they qualify.
 */
export function describeAggregationSpec(spec: ReportSpec, names: SpecNames): string {
    const parts = [MEASURE_LABELS[spec.measure], ...describeFilters(spec, names)];
    parts.push(`by ${(GROUP_LABELS[spec.groupBy] ?? spec.groupBy).toLowerCase()}`);
    if (spec.bucket !== 'None') parts.push(BUCKET_WORDS[spec.bucket]);
    parts.push(...rangeParts(spec));
    if (spec.compare) parts.push(COMPARE_WORDS[spec.compare]);
    return parts.join(' · ');
}

/** A Transactions report's Kinds, as its describer opens: what the list holds. */
const KIND_WORDS: Readonly<Record<ReportTransactionKind, string>> = {
    Expense: 'expenses',
    Income: 'income',
    Transfer: 'transfers',
};

/**
 * What a Transactions report lists: its kinds ("Every transaction" with none
 * picked, which takes in adjustments too), its filters, its range and date basis.
 * A list has no measure, grouping or period to name.
 */
export function describeTransactionsSpec(spec: ReportSpec, names: SpecNames): string {
    const kinds = spec.kinds ?? [];
    const order: readonly ReportTransactionKind[] = ['Expense', 'Income', 'Transfer'];
    const words = order.filter((k) => kinds.includes(k)).map((k) => KIND_WORDS[k]);
    const lead = words.length === 0 ? 'Every transaction'
        : (words.length === 1 ? words[0]! : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);
    const first = lead.charAt(0).toUpperCase() + lead.slice(1);
    return [first, ...describeFilters(spec, names), ...rangeParts(spec)].join(' · ');
}

/**
 * What a report of its own kind names in its subtitle (ADR-0118), as each report's
 * leading word: the catalog's name.
 */
const KIND_TITLES: Readonly<Record<Exclude<ReportKind, 'transactions'>, string>> = {
    'net-worth': 'Net worth',
    balances: 'Account balances',
    portfolio: 'Portfolio',
    allocation: 'Asset allocation',
    gains: 'Capital gains',
    'investment-income': 'Investment income',
    returns: 'Returns',
    'holdings-performance': 'Holdings performance',
    'loan-schedule': 'Loan schedule',
};

/**
 * Each grouping as its Group by control names it. The describer says it lowered
 * ("by asset class"); the controls and a table's first column say it as it is.
 */
export const GROUPING_LABELS: Readonly<Record<ReportGrouping, string>> = {
    Type: 'Type',
    Folder: 'Folder',
    Security: 'Security',
    Account: 'Account',
    AssetClass: 'Asset class',
    Region: 'Region',
    Vehicle: 'Vehicle',
    TaxTreatment: 'Tax treatment',
    Category: 'Category',
};

/** A tax treatment as a filter phrase says it ("taxable accounts"): Not set reads "unset". */
const TREATMENT_WORDS: Readonly<Record<ReportTaxTreatment, string>> = {
    Taxable: 'taxable',
    TaxDeferred: 'tax-deferred',
    TaxFree: 'tax-free',
    Other: 'other',
    NotSet: 'unset',
};

const SECURITY: Noun = { a: 'a', one: 'security', many: 'securities' };

/** "A and B", and "A, B and C": the things a report of its own kind covers, all of them. */
function allOf(values: readonly string[]): string {
    if (values.length <= 1) return values.join('');
    return `${values.slice(0, -1).join(', ')} and ${values[values.length - 1]}`;
}

/**
 * The accounts or securities a report covers, named and joined with "and", with
 * what the ledger no longer has said beside them ("Brokerage and an account that no
 * longer exists"). Before the names arrive the filter is still applied, so it is said
 * without them ("filtered on 2 accounts"). Null when the list is empty.
 */
function coverPhrase(resolved: ResolvedIds | null, noun: Noun): string | null {
    if (resolved === null) return null;
    if (resolved.state === 'unread') {
        return resolved.count === 1 ? `filtered on ${noun.a} ${noun.one}` : `filtered on ${resolved.count} ${noun.many}`;
    }
    const gone = resolved.gone === 0 ? []
        : [resolved.gone === 1 ? `${noun.a} ${noun.one} that no longer exists` : `${resolved.gone} ${noun.many} that no longer exist`];
    return allOf([...resolved.names, ...gone]);
}

/**
 * A report of its own kind (ADR-0118, "Describing a report"), in the words of its controls:
 * its name, what it covers (tax treatments, accounts, securities), its grouping, its
 * period and its range or as-of, each part joined by " · ". The server's
 * SavedReportDescriber says every one the same way, word for word.
 *
 * `today` is the reader's date, which a preset as-of names its day by ("as of end of
 * last month (2026-10-31)"): a preset moves with the calendar, so the day it means is
 * part of what the report says.
 */
function describeKindSpec(spec: ReportSpec & { kind: Exclude<ReportKind, 'transactions'> }, names: SpecNames, today: string): string {
    const look = namers(names);
    const parts: (string | null)[] = [KIND_TITLES[spec.kind]];
    const accounts = () => coverPhrase(resolveIds(spec.accountIds, look.account), ACCOUNT);
    const securities = () => coverPhrase(resolveIds(spec.securityIds, look.security), SECURITY);
    const grouping = (kind: keyof typeof DEFAULT_GROUPING) =>
        `by ${GROUPING_LABELS[spec.grouping ?? DEFAULT_GROUPING[kind]].toLowerCase()}`;
    const period = () => (spec.bucket === 'None' ? null : BUCKET_WORDS[spec.bucket]);
    const asOf = () => asOfPhrase(spec.asOf, today);

    switch (spec.kind) {
        case 'net-worth':
            parts.push(accounts(), period(), rangeInSentence(spec));
            break;
        case 'balances':
        case 'allocation':
            parts.push(accounts(), grouping(spec.kind), asOf());
            break;
        case 'portfolio':
            parts.push(accounts(), securities(), grouping(spec.kind), asOf());
            break;
        case 'gains': {
            const treatments = inTreatmentOrder(spec.taxTreatments ?? []).map((t) => TREATMENT_WORDS[t]);
            parts.push(treatments.length > 0 ? `${anyOf(treatments)} accounts` : null);
            parts.push(accounts(), securities(), grouping(spec.kind), period(), rangeInSentence(spec));
            break;
        }
        case 'investment-income':
            parts.push(accounts(), securities(), grouping(spec.kind), period(), rangeInSentence(spec));
            break;
        case 'returns': {
            // The Gain chart draws no benchmark; the Index chart and the table compare with one.
            const gainChart = spec.view !== 'table' && spec.returnsShow === 'gain';
            parts.push(accounts(), period(), rangeInSentence(spec));
            if (spec.benchmark && !gainChart) parts.push(`vs ${spec.benchmark}`);
            break;
        }
        case 'holdings-performance':
            // Always its benchmark, as the server's describer says it: the report draws it
            // in the chart and the table whatever else is on screen.
            parts.push(accounts(), securities(), period(), rangeInSentence(spec));
            if (spec.benchmark) parts.push(`vs ${spec.benchmark}`);
            // Words only when the box is unticked, as the server's describer says it.
            if (spec.showInactive === false) parts.push('inactive securities hidden');
            break;
        case 'loan-schedule':
            // The loan named once its name is read; none named is the ledger's first loan.
            if (spec.loanAccountId !== undefined && look.account !== undefined) {
                parts.push(look.account(spec.loanAccountId) ?? `${ACCOUNT.a} ${ACCOUNT.one} that no longer exists`);
            }
            break;
    }
    return parts.filter((p): p is string => p !== null).join(' · ');
}

/**
 * Any spec, described by its own report's describer. `today` (the reader's
 * `yyyy-MM-dd`) is what a preset as-of names its day by.
 */
export function describeSpec(spec: ReportSpec, names: SpecNames, today: string = todayInputValue()): string {
    if (spec.kind === 'transactions') return describeTransactionsSpec(spec, names);
    if (spec.kind !== undefined) return describeKindSpec({ ...spec, kind: spec.kind }, names, today);
    return describeAggregationSpec(spec, names);
}
