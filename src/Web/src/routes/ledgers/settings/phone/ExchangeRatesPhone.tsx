import { useState, type ReactNode } from 'react';
import { Link, useParams } from '@tanstack/react-router';
import { ChevronRight } from 'lucide-react';

import { formatLedgerDateLong } from '@/lib/dates';
import { errorMessage } from '@/lib/errorMessage';
import { formatFxRate } from '@/lib/money';
import type { FxPair } from '@/lib/types';
import { Chip } from '@/components/ui/Chip';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { Panel, PanelBody } from '@/components/ui/Panel';
import { cn } from '@/lib/cn';

import { PhoneFieldScope } from '../../phone/PhoneFieldScope';
import {
    coveredThrough,
    missingDaysModel,
    missingSummary,
    pairKey,
    pairName,
    sourceOfPair,
} from '../exchangeRatesModel';
import { useExchangeRates, usePairLatest } from '../useExchangeRates';
import { AddRateSheet } from './AddRateSheet';
import { PairRatesSheet } from './PairRatesSheet';

const NOTE = PHONE_FIELD_TEXT.note;

/**
 * Settings, Exchange rates on a phone (ADR-0114 D9, D10): the desktop panel's words over the same hook
 * (`useExchangeRates`), drawn as cards and sheets. It is the section's body: the title bar, crumb and
 * back chevron are the Settings page's.
 *
 * In the desktop's order: the intro (with its link to Quotes), the amber summary when any pair has days
 * with no rate, one card per pair and the closing paragraph. The desktop's table becomes a card for each
 * pair, because a seven-column row does not fit a phone: the pair named as the desktop names it, then the
 * desktop's column names with their values (Source, Covered through, Latest rate, Missing days), and a
 * right chevron. The whole card is the target, as the desktop's row is; a tap opens the pair's rates in
 * a sheet (`PairRatesSheet`), and "+ Add rate" there opens the editor sheet (`AddRateSheet`) over it. The
 * "Needed for" column moves into the pair's sheet, for width.
 *
 * A viewer reads the same page without the add control.
 */
export function ExchangeRatesPhone() {
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const { canEdit, viewQuery, view, fetching, adding, startAdding, stopAdding } = useExchangeRates(ledgerId);
    // The pair whose rates are open, by key; its data is read from the view each time, so a refreshed view
    // shows in the sheet, and a pair the ledger no longer needs closes it.
    const [openKey, setOpenKey] = useState<string | null>(null);
    const open = view?.pairs.find((p) => pairKey(p) === openKey);

    return (
        <PhoneFieldScope>
            <div className="space-y-4">
                <header className="space-y-1">
                    <h2 className="text-base font-semibold">Exchange rates</h2>
                    <p className={cn('text-text-muted', NOTE)}>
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
                        <ul className="space-y-3">
                            {view!.pairs.map((p) => (
                                <PairCard key={pairKey(p)} ledgerId={ledgerId} pair={p} onOpen={() => setOpenKey(pairKey(p))} />
                            ))}
                        </ul>
                        <p className={cn('text-text-subtle', NOTE)}>
                            A day with no rate of its own uses the pair&apos;s last rate
                            before it. A day before a pair&apos;s first rate, or after the
                            date it is covered through, has none. A fetched pair is covered
                            through the last day it was fetched for; a manual one through
                            its latest entry.
                        </p>
                    </>
                )}
            </div>

            {open !== undefined ? (
                <PairRatesSheet
                    ledgerId={ledgerId}
                    pair={open}
                    onAdd={canEdit ? () => startAdding(open) : undefined}
                    onClose={() => setOpenKey(null)}
                />
            ) : null}

            {adding !== null ? (
                <AddRateSheet ledgerId={ledgerId} pair={adding} onClose={stopAdding} />
            ) : null}
        </PhoneFieldScope>
    );
}

/** The line over the pairs when any has days with no rate: how many, what those days read, and what can fill them. */
function MissingSummary({ pairs, canEdit, fetching }: {
    pairs: readonly FxPair[];
    canEdit: boolean;
    /** Whether Frankfurter is on for the reader; undefined until that is read. */
    fetching: boolean | undefined;
}) {
    const summary = missingSummary(pairs, canEdit, fetching);
    if (summary === null) return null;
    return (
        <div role="status" className="rounded border border-state-warning/40 bg-state-warning-soft p-3 text-state-warning">
            <p className="text-[0.9375rem] font-medium">{summary.headline}</p>
            <p className={cn('mt-1', NOTE)}>{summary.detail}</p>
        </div>
    );
}

/** A label and its value on one line of a pair's card, the value at the right. */
function Line({ label, children, warn = false }: { label: string; children: ReactNode; warn?: boolean }) {
    return (
        <span className="flex items-baseline justify-between gap-4 border-t border-border/60 py-2 text-[0.9375rem]">
            <span className="flex-none text-text-muted">{label}</span>
            <span className={cn('min-w-0 text-right', warn && 'text-state-warning')}>{children}</span>
        </span>
    );
}

/**
 * One needed pair as a card: the pair's name, where its rates come from, how far it is covered, its newest
 * stored rate, and the days it has none for. The card is one button; its rates open on a tap.
 */
function PairCard({ ledgerId, pair, onOpen }: { ledgerId: string; pair: FxPair; onOpen: () => void }) {
    const source = sourceOfPair(pair);
    const covered = coveredThrough(pair);
    const missing = missingDaysModel(pair);

    return (
        <li>
            <button
                type="button"
                aria-haspopup="dialog"
                onClick={onOpen}
                className={cn(
                    'block w-full rounded border border-border bg-surface px-3 pb-1 pt-3 text-left',
                    'hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                )}
            >
                <span className="flex min-h-control-44px items-center justify-between gap-2 pb-1">
                    <span className="font-mono text-[0.9375rem] font-medium">{pairName(pair)}</span>
                    <ChevronRight className="size-icon-lg text-text-muted" aria-hidden />
                </span>
                <Line label="Source">
                    {source.kind === 'fetched' ? (
                        <>
                            Frankfurter{' '}
                            {source.manual ? <Chip title="Some days were entered by hand.">Manual</Chip> : null}
                        </>
                    ) : source.kind === 'manual' ? (
                        <Chip>Manual</Chip>
                    ) : (
                        <span className="text-text-muted">Not fetched yet</span>
                    )}
                </Line>
                <Line label="Covered through">
                    {covered !== null ? (
                        <>
                            <span className="block font-mono tabular-nums">{formatLedgerDateLong(covered.date)}</span>
                            <span className={cn('block text-text-subtle', NOTE)}>{covered.caption}</span>
                        </>
                    ) : (
                        <span className="text-text-subtle">—</span>
                    )}
                </Line>
                <Line label="Latest rate">
                    <LatestRate ledgerId={ledgerId} pair={pair} />
                </Line>
                <Line label="Missing days" warn={pair.missingDays.length > 0}>
                    {missing.kind === 'none' ? (
                        <span className="text-text-muted">None</span>
                    ) : missing.kind === 'nothing-stored' ? (
                        <>
                            <span className="block font-medium">{missing.headline}</span>
                            <span className={cn('block', NOTE)}>{missing.note}</span>
                        </>
                    ) : (
                        <>
                            <span className="block font-medium">{missing.headline}</span>
                            {missing.spans.map((s) => (
                                <span key={s.key} className={cn('block', NOTE)}>{s.text}</span>
                            ))}
                        </>
                    )}
                </Line>
            </button>
        </li>
    );
}

/** A pair's newest stored rate (one row of its first page), or what stands in its place while it is read. */
function LatestRate({ ledgerId, pair }: { ledgerId: string; pair: FxPair }) {
    const { query, latest } = usePairLatest(ledgerId, pair);
    if (query.isPending) return <span className="text-text-subtle">Loading…</span>;
    if (query.isError) return <span className="text-state-danger">Could not load</span>;
    if (latest === null) return <span className="text-text-subtle">No rate stored</span>;
    return (
        <>
            <span className="block font-mono tabular-nums">
                {formatFxRate(latest.rate, pair.fromCurrency, pair.toCurrency)}
            </span>
            <span className={cn('block text-text-subtle', NOTE)}>{formatLedgerDateLong(latest.date)}</span>
        </>
    );
}
