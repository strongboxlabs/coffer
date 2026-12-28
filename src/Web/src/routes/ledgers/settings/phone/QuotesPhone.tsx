import { useId, useMemo, useRef, type ReactNode, type Ref } from 'react';
import { useParams } from '@tanstack/react-router';

import { fetchSchedule, saveSchedule } from '@/lib/api';
import { errorMessage } from '@/lib/errorMessage';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { FieldLabel } from '@/components/ui/FieldLabel';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { Input } from '@/components/ui/Input';
import { Panel, PanelBody } from '@/components/ui/Panel';
import { PendingScope } from '@/components/ui/pending';
import { useRowRemovalFocus } from '@/components/ui/rowRemovalFocus';
import { ScheduleControl } from '@/components/ScheduleControl';
import { cn } from '@/lib/cn';

import { PhoneFieldScope } from '../../phone/PhoneFieldScope';
import { benchmarkLabel, refusalText, useLedgerBenchmarks } from '../useLedgerBenchmarks';
import { YAHOO, providerLines, useMarketData } from '../useMarketData';

const NOTE = PHONE_FIELD_TEXT.note;

/**
 * Settings, Quotes on a phone (ADR-0057, ADR-0114 D1, D8): the desktop panel's words and writes over the
 * same hooks (`useMarketData`, `useLedgerBenchmarks`), drawn for a thumb. It is the section's body: the
 * title bar, crumb and back chevron are the Settings page's.
 *
 * The providers panel is the desktop's, not a row of switches: one nested card per provider with its
 * name and what it fetches and sends, and at the right the word "On" or "Off" beside a 44px checkbox
 * ("Enable <provider>"). Every checkbox writes the WHOLE list built from the last one read, so all of
 * them are one pending group; a viewer makes the choice too, as on the desktop. There is no Save: each
 * change applies at once. The daily refresh (`ScheduleControl touch`) is an editor's or owner's.
 *
 * Benchmarks (up to three funds or ETFs a Returns report can draw): each row has a Remove (a confirm
 * sheet, because a saved Returns report may carry it), and an owner or editor adds one through the
 * symbol field (48px, capitals asked of the keyboard) and Add, which stays off until a symbol is typed.
 * With three already, or Yahoo Finance off, adding is unavailable before anything is typed and the
 * reason is a line under the field (the way to the switch included).
 */
export function QuotesPhone() {
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const yahooSwitchId = useId();
    const {
        canEdit, providersQuery, prefsQuery, mutation, enabled, toggle, yahooOn,
    } = useMarketData(ledgerId);

    return (
        <PhoneFieldScope>
            <div className="space-y-4">
                <header className="space-y-1">
                    <h2 className="text-base font-semibold">Quotes</h2>
                    <p className={cn('text-text-muted', NOTE)}>
                        Choose which external providers may fetch data for this ledger:
                        end-of-day prices, and the exchange rates that convert totals
                        across currencies. Each makes outbound calls to a third-party
                        service only when enabled; prices derived from your bank syncs
                        need no provider and always work.
                    </p>
                </header>

                <Panel>
                    <PanelBody className="space-y-3">
                        {providersQuery.isError || prefsQuery.isError ? (
                            <p role="alert" className="text-sm text-state-danger">
                                {errorMessage(providersQuery.error ?? prefsQuery.error, 'Could not update market-data settings.')}
                            </p>
                        ) : null}

                        {mutation.isError ? (
                            <p role="alert" className="text-sm text-state-danger">
                                {errorMessage(mutation.error, 'Could not update market-data settings.')}
                            </p>
                        ) : null}

                        {providersQuery.isPending || prefsQuery.isPending ? (
                            <p className="text-sm text-text-subtle">Loading…</p>
                        ) : !providersQuery.data || providersQuery.data.length === 0 ? (
                            <p className="text-sm text-text-muted">
                                No external market-data providers are available.
                            </p>
                        ) : (
                            // Every checkbox writes the whole list, built from the last one read: one
                            // group (pending.ts), so a change of any holds them all until its save has
                            // landed, and a second change never drops the first.
                            <PendingScope>
                                <ul className="divide-y divide-border/60 rounded border border-border">
                                    {providersQuery.data.map((p) => (
                                        <li key={p.key} className="flex items-start justify-between gap-3 py-1 pl-3 pr-2">
                                            <div className="min-w-0 space-y-0.5 py-2">
                                                <span className="text-[0.9375rem] font-medium">{p.displayName}</span>
                                                {providerLines(p.key, p.host).map((line) => (
                                                    <p key={line} className={cn('text-text-muted', NOTE)}>{line}</p>
                                                ))}
                                            </div>
                                            <label className="flex min-h-control-44px shrink-0 items-center gap-2 text-[0.9375rem] text-text-muted">
                                                <span>{enabled.includes(p.key) ? 'On' : 'Off'}</span>
                                                <Checkbox
                                                    boxSize="lg"
                                                    id={p.key === YAHOO ? yahooSwitchId : undefined}
                                                    checked={enabled.includes(p.key)}
                                                    aria-label={`Enable ${p.displayName}`}
                                                    pending={mutation.isPending}
                                                    onChange={(e) => toggle(p.key, e.target.checked)}
                                                />
                                            </label>
                                        </li>
                                    ))}
                                </ul>
                            </PendingScope>
                        )}

                        {canEdit ? (
                            <div className="border-t border-border/60 pt-3">
                                <ScheduleControl
                                    touch
                                    queryKey={['schedule', ledgerId, 'quote-refresh']}
                                    load={() => fetchSchedule(ledgerId, 'quote-refresh')}
                                    save={(body) => saveSchedule(ledgerId, 'quote-refresh', body)}
                                    label="Refresh prices and exchange rates automatically each day"
                                    note="uses the providers enabled above"
                                />
                            </div>
                        ) : null}
                    </PanelBody>
                </Panel>

                <BenchmarksPhone
                    ledgerId={ledgerId}
                    canEdit={canEdit}
                    yahooOn={yahooOn}
                    onFocusYahoo={() => document.getElementById(yahooSwitchId)?.focus()}
                />
            </div>
        </PhoneFieldScope>
    );
}

/** The ledger's benchmarks on a phone: the desktop section's rows, add form and refusals over `useLedgerBenchmarks`. */
function BenchmarksPhone({ ledgerId, canEdit, yahooOn, onFocusYahoo }: {
    ledgerId: string;
    canEdit: boolean;
    /** The reader's Yahoo opt-in; undefined while it is read. */
    yahooOn: boolean | undefined;
    /** Moves focus to the Yahoo Finance checkbox above. */
    onFocusYahoo: () => void;
}) {
    const symbolId = useId();
    const hintId = useId();
    const errorId = useId();
    const headingId = useId();
    const {
        benchmarksQuery, benchmarks, symbol, setSymbol, typed, removing, setRemoving,
        removeMutation, unavailable, busy, addRefusal, addCode,
        symbolInvalid, sentSymbol, canAdd, hint: hintModel, submit, confirmRemove,
    } = useLedgerBenchmarks(ledgerId, { canEdit, yahooOn });
    // An add that lands clears the symbol, which disables Add with focus on it; focus goes to the
    // field it waits on (ADR-0023 §L).
    const symbolRef = useRef<HTMLInputElement>(null);

    // A removed benchmark takes its Remove with it: focus goes to the next row's Remove, the previous
    // row's, else the add control (ADR-0023 §L): the symbol field while it takes input, else the way to
    // the switch the add waits on, else (while the opt-in is still read) the section's own region.
    const yahooLinkRef = useRef<HTMLButtonElement>(null);
    const regionRef = useRef<HTMLDivElement>(null);
    const home = useMemo(() => ({
        get current(): HTMLElement | null {
            const field = symbolRef.current;
            if (field !== null && !field.disabled) return field;
            return yahooLinkRef.current ?? regionRef.current;
        },
    }), []);
    const removeControl = useRowRemovalFocus(benchmarks.map((b) => b.id), home);

    const yahooOff = (linkRef?: Ref<HTMLButtonElement>) => (
        <>
            Adding a benchmark checks the symbol with Yahoo Finance, which is off for this ledger.{' '}
            <button
                ref={linkRef}
                type="button"
                className={cn(
                    'inline-flex min-h-control-44px items-center rounded font-medium text-accent hover:underline',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                )}
                onClick={onFocusYahoo}
            >
                Turn on Yahoo Finance above
            </button>
        </>
    );

    let hint: ReactNode;
    if (hintModel.kind === 'cap') {
        hint = <p id={hintId} className={cn('text-text-subtle', NOTE)}>3 of 3 used. Remove one to add another.</p>;
    } else if (hintModel.kind === 'yahoo-off') {
        hint = <p id={hintId} className={cn('text-text-muted', NOTE)}>{yahooOff(yahooLinkRef)}</p>;
    } else {
        hint = (
            <p id={hintId} className={cn('text-text-subtle', NOTE)}>
                Funds and ETFs only · {hintModel.used} of {hintModel.max} used.
            </p>
        );
    }

    return (
        <div className="space-y-3">
            <header className="space-y-1">
                <h3 id={headingId} className="text-[0.9375rem] font-semibold">Benchmarks</h3>
                <p className={cn('text-text-muted', NOTE)}>
                    Funds or ETFs a Returns report can draw beside this ledger&apos;s return,
                    up to three. Each one&apos;s dividend-adjusted close comes from Yahoo
                    Finance, so the comparison is total return: price plus reinvested
                    dividends.
                </p>
            </header>
            <Panel
                ref={regionRef}
                role="group"
                aria-labelledby={headingId}
                tabIndex={-1}
                className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
                {/* Add and every Remove exclude each other: a remove that landed while an add was
                    checked would leave the count the add was judged by out of date. One group, so a
                    press of either holds the rest (pending.ts). */}
                <PendingScope>
                    <PanelBody className="space-y-3">
                        {benchmarksQuery.isPending ? (
                            <p className="text-sm text-text-subtle">Loading…</p>
                        ) : benchmarksQuery.isError ? (
                            <p role="alert" className="text-sm text-state-danger">
                                {errorMessage(benchmarksQuery.error, 'Could not load the benchmarks.')}
                            </p>
                        ) : benchmarks.length === 0 ? (
                            <p className="text-sm text-text-muted">
                                No benchmarks yet.{canEdit ? ' Add a fund or ETF below to compare a Returns report with it.' : ''}
                            </p>
                        ) : (
                            <ul aria-label="Benchmarks" className="divide-y divide-border rounded border border-border">
                                {benchmarks.map((b) => (
                                    <li key={b.id} className="flex items-center gap-3 py-1.5 pl-3 pr-2 text-[0.9375rem]">
                                        <span className="min-w-0 flex-1 break-words font-medium text-text">
                                            {b.name}{' '}
                                            {b.name !== b.symbol ? (
                                                <span className="font-normal text-text-muted">{b.symbol}</span>
                                            ) : null}
                                        </span>
                                        <span className="text-[0.8125rem] text-text-muted">{b.currencyCode}</span>
                                        {canEdit ? (
                                            <Button
                                                ref={removeControl(b.id)}
                                                type="button"
                                                variant="secondary"
                                                size="touch"
                                                pending={busy}
                                                aria-label={`Remove ${b.symbol}`}
                                                onClick={() => setRemoving(b)}
                                            >
                                                Remove
                                            </Button>
                                        ) : null}
                                    </li>
                                ))}
                            </ul>
                        )}

                        {removeMutation.isError ? (
                            <p role="alert" className="text-sm text-state-danger">
                                {errorMessage(removeMutation.error, 'Could not remove the benchmark.')}
                            </p>
                        ) : null}

                        {canAdd ? (
                            <div className="space-y-2 border-t border-border pt-3">
                                <FieldLabel htmlFor={symbolId}>Add a benchmark</FieldLabel>
                                <form
                                    className="flex gap-2"
                                    onSubmit={(e) => {
                                        e.preventDefault();
                                        submit();
                                    }}
                                >
                                    <Input
                                        ref={symbolRef}
                                        id={symbolId}
                                        type="text"
                                        placeholder="Fund or ETF symbol, e.g. VT"
                                        autoComplete="off"
                                        autoCapitalize="characters"
                                        spellCheck={false}
                                        value={symbol}
                                        disabled={unavailable}
                                        pending={busy}
                                        aria-invalid={symbolInvalid ? true : undefined}
                                        aria-describedby={addRefusal ? `${errorId} ${hintId}` : hintId}
                                        onChange={(e) => setSymbol(e.target.value)}
                                        // The desktop's placeholder in full beside Add, which holds the width of
                                        // its "Checking…" label: 14px, as the placeholder is not what a phone
                                        // browser zooms on (the typed text stays 16px).
                                        className="min-w-0 flex-1 placeholder:text-sm"
                                    />
                                    <Button
                                        type="submit"
                                        size="touch"
                                        className="px-4"
                                        disabled={unavailable || typed.length === 0}
                                        pending={busy}
                                        fallbackFocusRef={symbolRef}
                                        pendingLabel="Checking…"
                                    >
                                        Add
                                    </Button>
                                </form>
                                {addRefusal ? (
                                    <p id={errorId} role="alert" className={cn('text-state-danger', NOTE)}>
                                        {addCode === 'benchmark-yahoo-off' ? yahooOff() : refusalText(addRefusal, sentSymbol)}
                                    </p>
                                ) : null}
                                {hint}
                            </div>
                        ) : null}
                    </PanelBody>
                </PendingScope>
            </Panel>

            <ConfirmDialog
                open={removing !== null}
                placement="sheet"
                variant="danger"
                title={removing ? `Remove “${benchmarkLabel(removing)}”?` : ''}
                body={
                    removing ? (
                        <>
                            Saved Returns reports that compare with{' '}
                            <span className="font-medium text-text">{removing.symbol}</span> will
                            show no benchmark until {removing.symbol} is added again.
                        </>
                    ) : null
                }
                confirmLabel="Remove"
                isConfirming={removeMutation.isPending}
                onConfirm={confirmRemove}
                onCancel={() => setRemoving(null)}
            />
        </div>
    );
}
