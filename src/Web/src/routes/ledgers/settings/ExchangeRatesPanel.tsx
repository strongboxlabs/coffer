import { type MouseEvent, useId } from 'react';
import { Link } from '@tanstack/react-router';

import { formatLedgerDateLong } from '@/lib/dates';
import { errorMessage } from '@/lib/errorMessage';
import { formatFxRate } from '@/lib/money';
import type { FxPair, FxPairSource, FxRate } from '@/lib/types';
import { LedgerHubSection } from '@/components/LedgerHubSection';
import { ActionFooter } from '@/components/ui/ActionFooter';
import { Chip } from '@/components/ui/Chip';
import { Modal } from '@/components/ui/Modal';
import { Panel, PanelBody } from '@/components/ui/Panel';
import { PendingLabel } from '@/components/ui/PendingLabel';
import { pendingTextProps, usePendingButtonProps } from '@/components/ui/pending';

import {
    coverageSentence,
    coveredThrough,
    missingDaysModel,
    missingSummary,
    neededByLine,
    pairKey,
    pairName,
    rateSourceOf,
    sourceOfPair,
} from './exchangeRatesModel';
import { useAddRate, useExchangeRates, usePairLatest, usePairRates } from './useExchangeRates';

const CAPTION = 'text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted';
// A pending field (aria-disabled, pending.ts) looks as a disabled one does.
const FIELD = 'w-full rounded border border-border bg-surface px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent aria-disabled:cursor-not-allowed aria-disabled:opacity-50';

const LINK = 'text-accent hover:underline';

/**
 * One thing that needs a pair, named and linked (RATES-1b): an account with its
 * currency; a security with the currency it is priced in and the account holding it;
 * a benchmark with the returns it is drawn against. The row opens the pair's rates on
 * a click, so a link here keeps its click to itself.
 */
function NeededBy({ ledgerId, pair, source }: { ledgerId: string; pair: FxPair; source: FxPairSource }) {
    const keep = (e: MouseEvent) => e.stopPropagation();
    const line = neededByLine(pair, source);
    switch (line.kind) {
        case 'position':
            return (
                <span className="block">
                    <Link
                        to="/ledgers/$ledgerId/securities/$securityId"
                        params={{ ledgerId, securityId: line.id }}
                        onClick={keep}
                        className={LINK}
                    >
                        {line.label}
                    </Link>
                    <span className="block text-[0.6875rem] text-text-subtle">
                        {line.note}
                    </span>
                </span>
            );
        case 'benchmark':
            return (
                <span className="block">
                    <Link
                        to="/ledgers/$ledgerId/settings"
                        params={{ ledgerId }}
                        search={{ tab: 'quotes' }}
                        onClick={keep}
                        className={LINK}
                    >
                        {line.label}
                    </Link>
                    <span className="block text-[0.6875rem] text-text-subtle">
                        {line.note}
                    </span>
                </span>
            );
        default:
            return (
                <span className="block">
                    <Link
                        to="/ledgers/$ledgerId/accounts/$accountId"
                        params={{ ledgerId, accountId: line.id }}
                        onClick={keep}
                        className={LINK}
                    >
                        {line.label}
                    </Link>
                </span>
            );
    }
}

/** The Missing days cell (ADR-0114 D9): none; every needed day, when no rate is stored;
 *  or how many days and which. */
function MissingDays({ pair }: { pair: FxPair }) {
    const model = missingDaysModel(pair);
    if (model.kind === 'none') return <span className="text-text-muted">None</span>;
    if (model.kind === 'nothing-stored') {
        return (
            <>
                <span className="font-medium">{model.headline}</span>
                <span className="block text-[0.6875rem]">{model.note}</span>
            </>
        );
    }
    return (
        <>
            <span className="font-medium">{model.headline}</span>
            {model.spans.map((s) => (
                <span key={s.key} className="block text-[0.6875rem]">{s.text}</span>
            ))}
        </>
    );
}

/** A stored rate's source, as the rates table names it. */
function SourceCell({ rate }: { rate: FxRate }) {
    const source = rateSourceOf(rate);
    return source.manual
        ? <Chip>Manual</Chip>
        : <span title={source.title}>Frankfurter</span>;
}

/**
 * Settings → Exchange rates (ADR-0114 D9, D10): the currency pairs the ledger needs to
 * combine its accounts into its reporting currency, how far each is covered, and each
 * pair's stored rates, newest first. A day with no stored rate can take one typed by
 * an owner or an editor; a viewer sees the same view without the add control. A stored
 * rate is never changed, so no row has an edit control.
 */
export function ExchangeRatesPanel({ ledgerId }: { ledgerId: string }) {
    const {
        canEdit, viewQuery, view, fetching, toggle, isOpen, adding, startAdding, stopAdding,
    } = useExchangeRates(ledgerId);

    return (
        <div className="space-y-4">
            <header className="space-y-1">
                <h2 className="text-base font-semibold">Exchange rates</h2>
                <p className="text-sm text-text-muted">
                    The currency pairs this ledger needs to combine its accounts into its
                    reporting currency
                    {view ? <>, <span className="font-mono font-medium text-text">{view.reportingCurrency}</span></> : null}
                    , and how far each is covered. Rates are fetched from Frankfurter while it
                    is on in{' '}
                    <Link
                        to="/ledgers/$ledgerId/settings"
                        params={{ ledgerId }}
                        search={{ tab: 'quotes' }}
                        className="font-medium text-accent hover:underline"
                    >
                        Quotes
                    </Link>
                    ; a day with no stored rate can take one entered by hand. Every
                    account&apos;s own figures stay in its own currency.
                </p>
            </header>

            {viewQuery.isPending ? (
                <p className="text-sm text-text-subtle">Loading…</p>
            ) : viewQuery.isError ? (
                <p role="alert" className="text-sm text-state-danger">
                    {errorMessage(viewQuery.error, 'Could not load the exchange rates.')}
                </p>
            ) : view!.pairs.length === 0 ? (
                <Panel>
                    <PanelBody>
                        <p className="text-sm text-text-muted">
                            Every account and price is in {view!.reportingCurrency}, so nothing
                            converts and this ledger needs no exchange rate.
                        </p>
                    </PanelBody>
                </Panel>
            ) : (
                <>
                    <MissingSummary pairs={view!.pairs} canEdit={canEdit} fetching={fetching} />
                    <Panel>
                        <table className="w-full text-sm">
                            <thead className="border-b border-border text-[0.6875rem] uppercase tracking-wider text-text-muted">
                                <tr>
                                    <th className="px-4 py-2 text-left font-semibold">Pair</th>
                                    <th className="px-4 py-2 text-left font-semibold">Needed for</th>
                                    <th className="px-4 py-2 text-left font-semibold">Source</th>
                                    <th className="px-4 py-2 text-left font-semibold">Covered through</th>
                                    <th className="px-4 py-2 text-right font-semibold">Latest rate</th>
                                    <th className="px-4 py-2 text-left font-semibold">Missing days</th>
                                    <th className="px-4 py-2 text-right font-semibold" aria-hidden></th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-border/60">
                                {view!.pairs.map((p) => (
                                    <PairRow
                                        key={pairKey(p)}
                                        ledgerId={ledgerId}
                                        pair={p}
                                        expanded={isOpen(p)}
                                        onToggle={() => toggle(p)}
                                    />
                                ))}
                            </tbody>
                        </table>
                        <div className="border-t border-border/60 px-4 py-2">
                            <p className="text-xs text-text-subtle">
                                A day with no rate of its own uses the pair&apos;s last rate
                                before it. A day before a pair&apos;s first rate, or after the
                                date it is covered through, has none. A fetched pair is covered
                                through the last day it was fetched for; a manual one through
                                its latest entry.
                            </p>
                        </div>
                    </Panel>

                    {view!.pairs.filter((p) => isOpen(p)).map((p) => (
                        <PairRates
                            key={pairKey(p)}
                            ledgerId={ledgerId}
                            pair={p}
                            onAdd={canEdit ? () => startAdding(p) : undefined}
                        />
                    ))}
                </>
            )}

            {adding !== null ? (
                <AddRateDialog ledgerId={ledgerId} pair={adding} onClose={stopAdding} />
            ) : null}
        </div>
    );
}

/** The line over the pairs when any has days with no rate (RATES-1b): how many, what
 *  those days read (the mark every screen prints, ADR-0114 D9), and what can fill them:
 *  a rate typed by an owner or an editor (ADR-0114 D10), and a fetch only while the
 *  reader's Frankfurter switch is on (ADR-0114 D8). Nothing when every pair is covered. */
function MissingSummary({ pairs, canEdit, fetching }: {
    pairs: readonly FxPair[];
    canEdit: boolean;
    /** Whether Frankfurter is on for the reader; undefined until that is read. */
    fetching: boolean | undefined;
}) {
    const summary = missingSummary(pairs, canEdit, fetching);
    if (summary === null) return null;
    return (
        <div role="status" className="rounded border border-state-warning/40 bg-state-warning-soft p-3 text-sm text-state-warning">
            <p className="font-medium">{summary.headline}</p>
            <p className="mt-1 text-xs">{summary.detail}</p>
        </div>
    );
}

/** One needed pair in the table: what needs it, where its rates come from, how far it
 *  is covered, its newest stored rate, and the days it has none for. */
function PairRow({ ledgerId, pair, expanded, onToggle }: {
    ledgerId: string;
    pair: FxPair;
    expanded: boolean;
    onToggle: () => void;
}) {
    const source = sourceOfPair(pair);
    const covered = coveredThrough(pair);
    // The newest stored rate, one row of the pair's first page.
    const { query: latestQuery, latest } = usePairLatest(ledgerId, pair);

    return (
        <tr className="cursor-pointer hover:bg-surface-hover" onClick={onToggle}>
            <td className="whitespace-nowrap px-4 py-2 font-mono font-medium">{pairName(pair)}</td>
            <td className="px-4 py-2">
                {pair.neededBy.map((s) => (
                    <NeededBy
                        key={`${s.neededFor}-${s.id}-${s.accountId ?? ''}`}
                        ledgerId={ledgerId}
                        pair={pair}
                        source={s}
                    />
                ))}
            </td>
            <td className="px-4 py-2 text-left text-[0.6875rem] text-text-muted">
                {source.kind === 'fetched' ? (
                    <>
                        Frankfurter{' '}
                        {source.manual ? <Chip title="Some days were entered by hand.">Manual</Chip> : null}
                    </>
                ) : source.kind === 'manual' ? (
                    <Chip>Manual</Chip>
                ) : (
                    'Not fetched yet'
                )}
            </td>
            <td className="whitespace-nowrap px-4 py-2">
                {covered !== null ? (
                    <>
                        <span className="font-mono text-[0.75rem] tabular-nums">
                            {formatLedgerDateLong(covered.date)}
                        </span>
                        <span className="block text-[0.6875rem] text-text-subtle">
                            {covered.caption}
                        </span>
                    </>
                ) : (
                    <span className="text-text-subtle">—</span>
                )}
            </td>
            <td className="whitespace-nowrap px-4 py-2 text-right">
                {latestQuery.isPending ? (
                    <span className="text-text-subtle">Loading…</span>
                ) : latestQuery.isError ? (
                    <span className="text-state-danger">Could not load</span>
                ) : latest === null ? (
                    <span className="text-text-subtle">No rate stored</span>
                ) : (
                    <>
                        <span className="font-mono tabular-nums">
                            {formatFxRate(latest.rate, pair.fromCurrency, pair.toCurrency)}
                        </span>
                        <span className="block text-[0.6875rem] text-text-subtle">
                            {formatLedgerDateLong(latest.date)}
                        </span>
                    </>
                )}
            </td>
            <td className={`px-4 py-2 ${pair.missingDays.length > 0 ? 'text-state-warning' : ''}`}>
                <MissingDays pair={pair} />
            </td>
            <td className="px-4 py-2 text-right text-[0.6875rem] text-text-subtle">
                {/* A real button, so the keyboard opens the rates as the pointer does. */}
                <button
                    type="button"
                    aria-expanded={expanded}
                    aria-label={`${expanded ? 'Hide' : 'Show'} ${pair.fromCurrency} to ${pair.toCurrency} rates`}
                    onClick={(e) => {
                        e.stopPropagation();
                        onToggle();
                    }}
                    className="rounded hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                    rates →
                </button>
            </td>
        </tr>
    );
}

/** One pair's stored rates, newest first, a page at a time (RATES-2). */
function PairRates({ ledgerId, pair, onAdd }: {
    ledgerId: string;
    pair: FxPair;
    /** Absent for a viewer: no rate can be added. */
    onAdd?: () => void;
}) {
    const pendingProps = usePendingButtonProps();
    const { ratesQuery, rates, hasMore, loadingMore, loadMore } = usePairRates(ledgerId, pair);

    return (
        <LedgerHubSection
            sectionKey={`fx-${pairKey(pair)}`}
            ledgerId={ledgerId}
            title={pairName(pair)}
            count={ratesQuery.data ? rates.length : undefined}
            totalCount={pair.rateCount}
            headerAction={onAdd ? (
                <button
                    type="button"
                    onClick={onAdd}
                    aria-label={`Add a ${pair.fromCurrency} to ${pair.toCurrency} rate`}
                    className="font-medium text-accent hover:underline"
                >
                    + Add rate
                </button>
            ) : undefined}
        >
            <div className="border-b border-border/60 px-4 py-2">
                <p className="text-xs text-text-muted">{coverageSentence(pair)}</p>
            </div>
            {ratesQuery.isPending ? (
                <PanelBody>
                    <p className="text-sm text-text-subtle">Loading…</p>
                </PanelBody>
            ) : ratesQuery.isError ? (
                <PanelBody>
                    <p role="alert" className="text-sm text-state-danger">
                        {errorMessage(ratesQuery.error, 'Could not load the rates.')}
                    </p>
                </PanelBody>
            ) : rates.length === 0 ? (
                <PanelBody>
                    <p className="text-sm text-text-muted">No rate is stored for this pair yet.</p>
                </PanelBody>
            ) : (
                <>
                    <table className="w-full text-sm">
                        <thead className="border-b border-border text-[0.6875rem] uppercase tracking-wider text-text-muted">
                            <tr>
                                <th className="px-4 py-2 text-left font-semibold">As of</th>
                                <th className="px-4 py-2 text-right font-semibold">Rate</th>
                                <th className="px-4 py-2 text-left font-semibold">Source</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-border/60">
                            {rates.map((r) => (
                                <tr key={r.date}>
                                    <td className="px-4 py-2 font-mono text-[0.75rem] tabular-nums">
                                        {formatLedgerDateLong(r.date)}
                                    </td>
                                    <td className="px-4 py-2 text-right font-mono tabular-nums">
                                        {formatFxRate(r.rate, pair.fromCurrency, pair.toCurrency)}
                                    </td>
                                    <td className="px-4 py-2 text-left text-[0.6875rem] text-text-muted">
                                        <SourceCell rate={r} />
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    {hasMore ? (
                        <div className="border-t border-border/60 px-4 py-2 text-center">
                            <button
                                type="button"
                                {...pendingProps(loadingMore, loadMore)}
                                className="text-xs font-medium text-accent hover:underline disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                            >
                                <PendingLabel pending={loadingMore} label="Load more" pendingLabel="Loading…" />
                            </button>
                        </div>
                    ) : null}
                </>
            )}
            <div className="border-t border-border/60 px-4 py-2">
                <p className="text-xs text-text-subtle">
                    A stored rate is never changed, whatever its source. A fetch skips a day
                    that already has a rate.
                </p>
            </div>
        </LedgerHubSection>
    );
}

/**
 * Type a rate for a day with none (RATES-3, RATES-4). The pair is fixed; the day must
 * have begun on the server (UTC) and hold no stored rate, which the dialog looks up as
 * the day is picked, naming the rate already stored. A saved rate is marked Manual and
 * never changed. The server refuses a taken day too, as the backstop.
 */
function AddRateDialog({ ledgerId, pair, onClose }: {
    ledgerId: string;
    pair: FxPair;
    onClose: () => void;
}) {
    const dateId = useId();
    const rateId = useId();
    const hintId = useId();
    const {
        date, setDate, rateText, setRateText, today, taken, inFuture, hint, unavailable, addMutation,
        submit, refusal,
    } = useAddRate(ledgerId, pair, onClose);

    return (
        <Modal open onClose={onClose} titleId="add-rate-title" className="max-w-md">
            <form
                onSubmit={(e) => {
                    e.preventDefault();
                    submit();
                }}
            >
                <header className="border-b border-border px-4 py-3">
                    <h2 id="add-rate-title" className="text-base font-semibold">Add rate</h2>
                </header>
                <div className="space-y-3 p-4">
                    <div className="flex flex-col gap-1">
                        <span className={CAPTION}>Pair</span>
                        <p className="font-mono text-sm font-medium">{pairName(pair)}</p>
                    </div>
                    <div className="flex flex-col gap-1">
                        <label htmlFor={dateId} className={CAPTION}>Date *</label>
                        <input
                            id={dateId}
                            type="date"
                            required
                            autoFocus
                            max={today}
                            value={date}
                            aria-invalid={taken !== null || inFuture ? true : undefined}
                            aria-describedby={hintId}
                            onChange={(e) => setDate(e.target.value)}
                            className={`${FIELD} aria-invalid:border-state-danger`}
                            // The day and rate being saved hold until the save answers
                            // (ADR-0023 §L), so the hint keeps describing that day.
                            {...pendingTextProps<HTMLInputElement>(addMutation.isPending)}
                        />
                        {hint.kind === 'taken' && taken !== null ? (
                            <p id={hintId} role="alert" className="text-xs text-state-danger">
                                {formatLedgerDateLong(date)} already has a rate:{' '}
                                {formatFxRate(taken.rate, pair.fromCurrency, pair.toCurrency)}, from{' '}
                                {taken.source === 'manual' ? 'an entry by hand' : 'Frankfurter'}. A stored
                                rate is never changed or replaced, so pick a day with no rate.
                            </p>
                        ) : hint.kind === 'future' ? (
                            <p id={hintId} role="alert" className="text-xs text-state-danger">
                                {formatLedgerDateLong(date)} has not begun yet in UTC, the server&apos;s
                                day. A rate can be entered only for today or an earlier day.
                            </p>
                        ) : hint.kind === 'free' ? (
                            <p id={hintId} className="text-xs text-text-subtle">
                                No rate is stored for {formatLedgerDateLong(date)}.
                            </p>
                        ) : (
                            <p id={hintId} className="text-xs text-text-subtle">
                                A day with no stored rate, up to today (UTC).
                            </p>
                        )}
                    </div>
                    <div className="flex flex-col gap-1">
                        <label htmlFor={rateId} className={CAPTION}>Rate *</label>
                        <span className="flex items-center gap-2">
                            <span className="whitespace-nowrap font-mono text-sm text-text-muted">1 {pair.fromCurrency} =</span>
                            <input
                                id={rateId}
                                type="number"
                                step="any"
                                min="0"
                                required
                                value={rateText}
                                onChange={(e) => setRateText(e.target.value)}
                                className={FIELD}
                                {...pendingTextProps<HTMLInputElement>(addMutation.isPending)}
                            />
                            <span className="font-mono text-sm text-text-muted">{pair.toCurrency}</span>
                        </span>
                    </div>
                    <p className="text-xs text-text-subtle">
                        Saved as Manual. Once saved, a rate is never changed, and a later fetch
                        leaves this day alone, so check the figure first.
                    </p>
                    {refusal !== null ? (
                        <p role="alert" className="text-xs text-state-danger">
                            {refusal}
                        </p>
                    ) : null}
                </div>
                <ActionFooter
                    className="border-t border-border bg-surface-muted/30 px-4 py-2"
                    cancel={{ label: 'Cancel', onClick: onClose, pending: addMutation.isPending }}
                    confirm={{
                        label: 'Save',
                        type: 'submit',
                        disabled: unavailable,
                        pending: addMutation.isPending,
                        pendingLabel: 'Saving…',
                    }}
                />
            </form>
        </Modal>
    );
}
