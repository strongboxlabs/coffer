import { useMemo, useRef } from 'react';
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { ArrowLeft } from 'lucide-react';

import { fetchAccounts, fetchReportLines, fetchTags, isTransactionsSort, reportLinesQuery, specToQuery } from '@/lib/api';
import { buildAccountNameMap, buildAccountPathMap } from '@/lib/accountPath';
import { systemCategoryIds } from '@/lib/categoryChip';
import { cn } from '@/lib/cn';
import { rateUnavailableTitle } from '@/lib/conversion';
import { errorMessage } from '@/lib/errorMessage';
import { formatCurrency, formatSignedChange } from '@/lib/money';
import { useLedgerRole } from '@/lib/useLedgerRole';
import { Breadcrumb } from '@/components/ui/Breadcrumb';
import { Button } from '@/components/ui/Button';
import { MainArea, MainPane, TopBar } from '@/components/ui/SidebarLayout';
import { ExchangeRatesLink } from '@/components/ConversionNote';
import type {
    ReportDateBasis, ReportLine, ReportLinesResult, ReportSortDir, ReportSpec, TransactionsSortBy,
} from '@/types/report';

import { ListError } from '../structure/StructureStates';
import { AGGREGATION_REPORT_NAME, TRANSACTIONS_REPORT_NAME } from './catalog';
import { describeTransactionsSpec } from './describeSpec';
import { ExportMenu } from './ExportMenu';
import { FiltersPrintLine } from './FiltersPrintLine';
import { KindsPicker } from './KindsPicker';
import { RangePicker, describeRange } from './RangePicker';
import { exportFileName } from './reportExport';
import { ReportFilterChips } from './ReportFilterChips';
import { ReportFilterControls } from './ReportFilterControls';
import {
    activeFilterCount, amountCurrencyOf, goneFilterMessage, ledgerHasSeveralCurrencies, type SpecNames,
} from './reportFilters';
import { ReportHeader } from './ReportHeader';
import { LineAmount, LineCategory, LineDate, LinePayee, LineStatus } from './ReportLineCells';
import { Select } from './ReportSelect';
import { rangePatch, specFromSearch, type ReportSearch } from './reportSpec';
import { RunStatus } from './RunStatus';

/**
 * The Transactions report (ADR-0117 D5): every transaction in a range, filtered
 * and sorted, with the range's totals above it, ready to export. Saved, pinned and
 * shared like any report; never a chart (ADR-0104 D4).
 *
 * ONE LINE PER ACCOUNT A TRANSACTION TOUCHES. A line is a real account's, as its
 * register shows it (its memo, tags, status, and amount with money in positive),
 * so a transfer between two of the ledger's accounts is two lines, drawn as a pair
 * when they sit together. Income and Expenses leaves transfers out;
 * the Kinds control is where this report does.
 *
 * THE TOTALS ARE THE SERVER'S, over every line in range and not just the page shown,
 * converted into the reporting currency (ADR-0109 D8, ADR-0114 D7); when a rate is
 * missing they are withheld and the note says which.
 */

const SORTS: readonly string[] = ['Date:desc', 'Date:asc', 'Amount:desc', 'Amount:asc', 'Payee:asc', 'Payee:desc'];
const SORT_LABELS: Readonly<Record<string, string>> = {
    'Date:desc': 'Date ↓',
    'Date:asc': 'Date ↑',
    'Amount:desc': 'Amount ↓',
    'Amount:asc': 'Amount ↑',
    'Payee:asc': 'Payee A–Z',
    'Payee:desc': 'Payee Z–A',
};

const DATE_BASES: readonly ReportDateBasis[] = ['Posted', 'Tax'];
const DATE_BASIS_LABELS: Readonly<Record<ReportDateBasis, string>> = { Posted: 'Posted', Tax: 'Tax date' };

const COUNT = new Intl.NumberFormat();

const TH = 'sticky top-0 z-10 border-b border-border bg-surface-header px-3 py-2 text-left text-[0.625rem] font-semibold uppercase tracking-wider text-text-subtle';

export function TransactionsReportView() {
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const search = useSearch({ strict: false }) as ReportSearch;
    const navigate = useNavigate();

    const spec = useMemo(() => specFromSearch({ ...search, kind: 'transactions' }), [search]);
    const title = search.name ?? TRANSACTIONS_REPORT_NAME;
    const back = search.back;
    const backName = back ? back.name ?? AGGREGATION_REPORT_NAME : null;

    // Replaces the history entry, as every report's controls do: Back leaves the report.
    // An unsaved report a figure opened is named for that figure (ADR-0117 D6) only
    // while it lists the figure's lines: a change to which lines it lists lets the
    // name go, so the title, the file name and Save as stop naming a figure the page
    // no longer shows. A sort lists the same lines and keeps it; a saved report keeps
    // its own name and says Edited.
    const patch = (next: Partial<ReportSpec>) => {
        const sameLines = Object.keys(next).every((k) => k === 'sortBy' || k === 'sortDir');
        void navigate({
            to: '/ledgers/$ledgerId/reports/view',
            params: { ledgerId },
            search: {
                ...search,
                kind: 'transactions',
                ...next,
                name: search.saved === undefined && !sameLines ? undefined : search.name,
            },
            replace: true,
        });
    };
    const filterRef = useRef<HTMLButtonElement>(null);

    const requestKey = specToQuery(spec);
    const linesQuery = useInfiniteQuery({
        queryKey: ['report-lines', ledgerId, requestKey],
        initialPageParam: 0,
        queryFn: ({ pageParam }) => fetchReportLines(ledgerId, spec, null, pageParam),
        getNextPageParam: (last) => (last.hasMore ? last.offset + last.limit : undefined),
        // A changed control keeps the bar where it is while the body says Running.
        placeholderData: keepPreviousData,
    });
    const first = linesQuery.data?.pages[0];
    const lines = useMemo(() => linesQuery.data?.pages.flatMap((p) => p.lines) ?? [], [linesQuery.data]);

    // What names the filters, as the aggregation view reads them (ReportView).
    const accountsQuery = useQuery({
        queryKey: ['accounts', ledgerId, { includeInactive: true }],
        queryFn: () => fetchAccounts(ledgerId, { includeInactive: true }),
    });
    const tagsQuery = useQuery({
        queryKey: ['tags', ledgerId],
        queryFn: () => fetchTags(ledgerId),
        enabled: (spec.tagIds?.length ?? 0) > 0,
    });
    const reporting = useLedgerRole(ledgerId).ledger?.currencyCode;
    const names: SpecNames = {
        accounts: accountsQuery.data,
        tags: tagsQuery.data,
        amountCurrency: amountCurrencyOf(reporting, accountsQuery.data),
    };
    const gone = goneFilterMessage(spec, names);
    const paths = useMemo(() => (accountsQuery.data ? buildAccountPathMap(accountsQuery.data) : undefined), [accountsQuery.data]);
    const ownNames = useMemo(() => (accountsQuery.data ? buildAccountNameMap(accountsQuery.data) : undefined), [accountsQuery.data]);
    const systemIds = useMemo(() => systemCategoryIds(accountsQuery.data), [accountsQuery.data]);

    const running = linesQuery.isPending || linesQuery.isPlaceholderData;
    const sortBy: TransactionsSortBy = isTransactionsSort(spec.sortBy) ? spec.sortBy : 'Date';
    const sortDir: ReportSortDir = spec.sortDir ?? 'desc';
    const pairs = transferPairs(lines);

    return (
        <MainArea>
            <TopBar>
                <Breadcrumb
                    items={[
                        {
                            label: 'Reports',
                            node: (
                                <Link to="/ledgers/$ledgerId/reports" params={{ ledgerId }} className="hover:underline">
                                    Reports
                                </Link>
                            ),
                        },
                        ...(back && backName !== null ? [{
                            label: backName,
                            node: (
                                <Link to="/ledgers/$ledgerId/reports/view" params={{ ledgerId }} search={back} className="hover:underline">
                                    {backName}
                                </Link>
                            ),
                        }] : []),
                        { label: title },
                    ]}
                />
            </TopBar>
            <MainPane>
                <div data-print="report" className="relative flex h-full min-w-0 flex-col p-5">
                    {back && backName !== null ? (
                        <Link
                            to="/ledgers/$ledgerId/reports/view"
                            params={{ ledgerId }}
                            search={back}
                            data-print="hide"
                            className="mb-1.5 inline-flex w-max items-center gap-1 rounded-sm text-xs text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        >
                            <ArrowLeft aria-hidden className="size-icon-xs" />
                            Back to {backName}
                        </Link>
                    ) : null}
                    <ReportHeader
                        ledgerId={ledgerId}
                        search={search}
                        spec={spec}
                        title={title}
                        exportMenu={(
                            // A failure it says (a file too large asks for a narrower range)
                            // shows only while the question it was of is on screen.
                            <ExportMenu
                                ledgerId={ledgerId}
                                question={reportLinesQuery(spec, null).toString()}
                                transactions={{
                                    fileName: exportFileName(title, describeRange(spec), 'transactions'),
                                    spec,
                                    count: running ? undefined : first?.count,
                                }}
                            />
                        )}
                    >
                        <p className="text-sm text-text-muted">{describeTransactionsSpec(spec, names)}</p>
                        <FiltersPrintLine spec={spec} names={names} />
                    </ReportHeader>

                    {/* Row one: which lines, and in what order. */}
                    <div className="mb-3 flex flex-wrap items-end gap-1.5" data-print="hide">
                        <RangePicker spec={spec} onChange={(range) => patch(rangePatch(spec, range))} />
                        <Select label="Dates" value={spec.dateBasis ?? 'Posted'} options={DATE_BASES}
                            labels={DATE_BASIS_LABELS}
                            onChange={(v) => patch({ dateBasis: v === 'Posted' ? undefined : v as ReportDateBasis })} />
                        <KindsPicker kinds={spec.kinds} onChange={(kinds) => patch({ kinds })} />
                        <Select
                            label="Sort"
                            value={`${sortBy}:${sortDir}`}
                            options={SORTS}
                            labels={SORT_LABELS}
                            onChange={(v) => {
                                const [by, dir] = v.split(':') as [TransactionsSortBy, ReportSortDir];
                                patch({ sortBy: by, sortDir: dir });
                            }}
                        />
                    </div>

                    {/* Row two: Filter and its chips. */}
                    <div className="mb-3 flex items-center gap-1.5 text-[0.6875rem]" data-print="hide">
                        <ReportFilterControls
                            ledgerId={ledgerId}
                            spec={spec}
                            onChange={patch}
                            accounts={accountsQuery.data}
                            amountCurrency={names.amountCurrency ?? null}
                            severalCurrencies={ledgerHasSeveralCurrencies(reporting, accountsQuery.data)}
                            toggleRef={filterRef}
                        />
                        <ReportFilterChips spec={spec} names={names} onChange={patch} fallbackFocusRef={filterRef} />
                    </div>

                    <RunStatus running={running} failed={linesQuery.isError} />
                    {running ? null : linesQuery.isError ? (
                        <ListError
                            message={errorMessage(linesQuery.error, 'Could not run the report.')}
                            onRetry={() => void linesQuery.refetch()}
                        />
                    ) : first === undefined ? null : first.count === 0 ? (
                        <p className="text-xs text-text-muted">
                            {gone ?? (activeFilterCount(spec) > 0 || spec.kinds !== undefined
                                ? 'Nothing in this range matches the filters. Widen the range, or change the filters.'
                                : 'Nothing in this range. Widen the range.')}
                        </p>
                    ) : (
                        <>
                            <Totals result={first} ledgerId={ledgerId} />
                            <div className="flex min-h-0 flex-1 flex-col rounded border border-border bg-surface">
                                <div className="min-h-0 flex-1 overflow-auto">
                                    <table className="w-full text-sm">
                                        <thead>
                                            <tr>
                                                <th scope="col" className={TH}>Date</th>
                                                <th scope="col" className={TH}>Account</th>
                                                <th scope="col" className={TH}>Payee</th>
                                                <th scope="col" className={TH}>Category</th>
                                                <th scope="col" className={cn(TH, 'text-center')}>Status</th>
                                                <th scope="col" className={cn(TH, 'text-right')}>Amount</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {lines.map((line, i) => (
                                                <LineRow
                                                    key={line.legId}
                                                    line={line}
                                                    ledgerId={ledgerId}
                                                    pair={pairs[i] ?? null}
                                                    countedIn={first.currencyCode}
                                                    taxDates={spec.dateBasis === 'Tax'}
                                                    paths={paths}
                                                    names={ownNames}
                                                    systemIds={systemIds}
                                                />
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                                <div className="flex items-center justify-between gap-3 border-t border-border px-3 py-2.5 text-xs text-text-muted">
                                    <span>
                                        {linesQuery.hasNextPage
                                            ? `Showing ${COUNT.format(lines.length)} of ${COUNT.format(first.count)}`
                                            : `Showing all ${COUNT.format(lines.length)}`}
                                    </span>
                                    {linesQuery.hasNextPage ? (
                                        <span data-print="hide">
                                            <Button
                                                size="sm"
                                                variant="secondary"
                                                pending={linesQuery.isFetchingNextPage}
                                                pendingLabel="Loading…"
                                                onClick={() => void linesQuery.fetchNextPage()}
                                            >
                                                Load more
                                            </Button>
                                        </span>
                                    ) : null}
                                </div>
                            </div>
                        </>
                    )}
                </div>
            </MainPane>
        </MainArea>
    );
}

/**
 * The range's totals over every line, not one page: money in, money out and
 * the net, converted into the reporting currency. Withheld, with the note that says
 * which rate is missing, when any of them needs one: a total that left a line out
 * would read as the whole.
 */
function Totals({ result, ledgerId }: { result: ReportLinesResult; ledgerId: string }) {
    const cur = result.currencyCode;
    const scope = result.count === 1
        ? `1 transaction, converted to ${cur}`
        : `All ${COUNT.format(result.count)} transactions, converted to ${cur}`;
    const box = 'mb-3 flex flex-wrap items-baseline gap-x-5 gap-y-1 rounded border border-border bg-surface px-3 py-1.5 text-xs';
    if (result.moneyIn === null || result.moneyOut === null || result.net === null) {
        const missing = result.rateUnavailable ?? [];
        return (
            <p data-totals="withheld" className={cn(box, 'text-text-muted')}>
                <span>
                    Money in, money out and net are withheld: {missing.length > 0 ? rateUnavailableTitle(missing) : 'a rate they need is missing.'}
                </span>
                <ExchangeRatesLink ledgerId={ledgerId} />
            </p>
        );
    }
    const figure = 'font-mono text-[0.8125rem] font-semibold tabular-nums text-text';
    return (
        <div data-totals className={box} aria-label="Totals">
            <span className="flex items-baseline gap-1.5">
                <span className="text-text-muted">Money in</span>
                <span className={figure}>{formatCurrency(result.moneyIn, cur)}</span>
            </span>
            <span className="flex items-baseline gap-1.5">
                <span className="text-text-muted">Money out</span>
                {/* Sent as the negative it is; said as an amount, as its label says which way it went. */}
                <span className={figure}>{formatCurrency(Math.abs(result.moneyOut), cur)}</span>
            </span>
            <span className="flex items-baseline gap-1.5">
                <span className="text-text-muted">Net</span>
                <span className={figure}>{formatSignedChange(result.net, cur)}</span>
            </span>
            <span className="ml-auto text-text-subtle">{scope}</span>
        </div>
    );
}

/**
 * Where each line sits in a transfer's pair: the two lines of one transfer between
 * the ledger's own accounts, when the sort puts them side by side, are drawn as a
 * pair. Lines a sort puts apart are drawn alone.
 *
 * The two sides of ONE posting, not any two transfer lines of one transaction: a
 * transfer split two ways has four lines, and an amount sort or an account filter
 * can put two that are not each other's other side together. Each side names the
 * other's account, and the money goes out of one and into the other. A line that
 * names no other side (a brokerage's buy or sell) is never one side of a pair.
 */
function transferPairs(lines: readonly ReportLine[]): ('first' | 'second' | null)[] {
    const out: ('first' | 'second' | null)[] = lines.map(() => null);
    for (let i = 0; i + 1 < lines.length; i++) {
        const a = lines[i]!;
        const b = lines[i + 1]!;
        const sides = a.kind === 'Transfer' && b.kind === 'Transfer' && a.headerId === b.headerId
            && a.accountId === b.counterpartyAccountId && b.accountId === a.counterpartyAccountId
            && Math.sign(a.amount) === -Math.sign(b.amount);
        if (out[i] === null && sides) {
            out[i] = 'first';
            out[i + 1] = 'second';
        }
    }
    return out;
}

function LineRow({ line, ledgerId, pair, countedIn, taxDates, paths, names, systemIds }: {
    line: ReportLine;
    ledgerId: string;
    pair: 'first' | 'second' | null;
    countedIn: string;
    taxDates: boolean;
    paths: ReadonlyMap<string, string> | undefined;
    names: ReadonlyMap<string, string> | undefined;
    systemIds: ReadonlySet<string>;
}) {
    // A pair shares a tint and a rule down its left edge; its second line joins the
    // first with a dashed rule rather than the list's solid one.
    const cell = cn(
        'px-3 py-2 align-top',
        pair === 'second' ? 'border-t border-dashed border-border' : 'border-t border-border',
    );
    return (
        <tr data-transfer-pair={pair ?? undefined} className={cn(pair !== null ? 'bg-surface-muted' : 'hover:bg-surface-hover')}>
            <td className={cn(cell, 'text-xs text-text-muted', pair !== null && 'shadow-[inset_3px_0_0_var(--color-border-strong)]')}>
                <LineDate line={line} />
            </td>
            <td className={cn(cell, 'text-xs text-text')}>{line.accountName}</td>
            <td className={cn(cell, 'min-w-0')}><LinePayee ledgerId={ledgerId} line={line} /></td>
            <td className={cn(cell, 'min-w-0')}><LineCategory line={line} paths={paths} names={names} systemIds={systemIds} inline /></td>
            <td className={cn(cell, 'text-center')}><LineStatus line={line} /></td>
            <td className={cn(cell, 'text-right tabular-nums text-text')}>
                <LineAmount line={line} countedIn={countedIn} taxDates={taxDates} signed />
            </td>
        </tr>
    );
}
