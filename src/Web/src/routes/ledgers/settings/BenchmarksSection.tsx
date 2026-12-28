import { useId, useMemo, useRef, type ReactNode, type Ref } from 'react';

import { errorMessage } from '@/lib/errorMessage';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { FieldLabel } from '@/components/ui/FieldLabel';
import { Input } from '@/components/ui/Input';
import { Panel, PanelBody } from '@/components/ui/Panel';
import { PendingScope } from '@/components/ui/pending';
import { useRowRemovalFocus } from '@/components/ui/rowRemovalFocus';

import { benchmarkLabel, refusalText, useLedgerBenchmarks } from './useLedgerBenchmarks';

/**
 * The ledger's benchmarks, on Settings → Quotes under the Yahoo Finance switch
 * (ADR-0114 D1, D2): up to three funds or ETFs a Returns report can draw beside the
 * ledger's return. Owners and editors add and remove them; a viewer sees the list.
 *
 * Adding one asks Yahoo Finance (egress), under the reader's own Yahoo opt-in, so with
 * Yahoo off the field and Add are disabled before anything is typed, with the reason
 * and a way to the switch where the hint goes (`yahooOn`, `onFocusYahoo`). The server
 * refuses too, in the same words. Removing one asks first, because a saved Returns
 * report may carry it.
 */
export function BenchmarksSection({ ledgerId, canEdit, yahooOn, onFocusYahoo }: {
    ledgerId: string;
    canEdit: boolean;
    /** The reader's Yahoo opt-in; undefined while it is read. */
    yahooOn: boolean | undefined;
    /** Moves focus to the Yahoo Finance switch above. */
    onFocusYahoo: () => void;
}) {
    const symbolId = useId();
    const hintId = useId();
    const errorId = useId();
    const {
        benchmarksQuery, benchmarks, symbol, setSymbol, typed, removing, setRemoving,
        removeMutation, unavailable, atCap, busy, addRefusal, addCode,
        symbolInvalid, sentSymbol, canAdd, hint: hintModel, submit, confirmRemove,
    } = useLedgerBenchmarks(ledgerId, { canEdit, yahooOn });
    // An add that lands clears the symbol, which disables Add with focus on it; focus
    // goes to the field it waits on (ADR-0023 §L).
    const symbolRef = useRef<HTMLInputElement>(null);

    // A removed benchmark takes its Remove with it: focus goes to the next row's
    // Remove, the previous row's, else the add control (ADR-0023 §L). The symbol field
    // is that control while it takes input; with Yahoo off it is disabled, and the way
    // to the switch the add waits on stands in for it; while the opt-in is still read
    // there is neither, and the section's own region takes focus, never the page.
    const yahooLinkRef = useRef<HTMLButtonElement>(null);
    const regionRef = useRef<HTMLDivElement>(null);
    const headingId = useId();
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
                className="font-medium text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                onClick={onFocusYahoo}
            >
                Turn on Yahoo Finance above
            </button>
        </>
    );

    let hint: ReactNode;
    if (hintModel.kind === 'cap') {
        hint = <p id={hintId} className="text-xs text-text-subtle">3 of 3 used. Remove one to add another.</p>;
    } else if (hintModel.kind === 'yahoo-off') {
        hint = <p id={hintId} className="text-sm text-text-muted">{yahooOff(yahooLinkRef)}</p>;
    } else {
        hint = (
            <p id={hintId} className="text-xs text-text-subtle">
                Funds and ETFs only · {hintModel.used} of {hintModel.max} used.
            </p>
        );
    }

    return (
        <div className="space-y-3">
            <header className="space-y-1">
                <h3 id={headingId} className="text-sm font-semibold">Benchmarks</h3>
                <p className="text-sm text-text-muted">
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
                {/* Add and every Remove exclude each other: a remove that landed while
                    an add was checked would leave the count the add was judged by out of
                    date. One group, so a press of either holds the rest (pending.ts). */}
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
                                <li key={b.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                                    <span className="flex-1 truncate font-medium text-text">
                                        {b.name}{' '}
                                        {b.name !== b.symbol ? (
                                            <span className="font-normal text-text-muted">{b.symbol}</span>
                                        ) : null}
                                    </span>
                                    <span className="text-[0.6875rem] text-text-muted">{b.currencyCode}</span>
                                    {canEdit ? (
                                        <Button
                                            ref={removeControl(b.id)}
                                            type="button"
                                            variant="secondary"
                                            size="sm"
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
                                className="flex max-w-md gap-2"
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
                                    spellCheck={false}
                                    value={symbol}
                                    disabled={unavailable}
                                    pending={busy}
                                    aria-invalid={symbolInvalid ? true : undefined}
                                    aria-describedby={addRefusal ? `${errorId} ${hintId}` : hintId}
                                    onChange={(e) => setSymbol(e.target.value)}
                                    className="flex-1"
                                />
                                <Button
                                    type="submit"
                                    disabled={unavailable || typed.length === 0}
                                    pending={busy}
                                    title={atCap ? 'A ledger keeps up to three benchmarks.' : undefined}
                                    fallbackFocusRef={symbolRef}
                                    pendingLabel="Checking…"
                                >
                                    Add
                                </Button>
                            </form>
                            {addRefusal ? (
                                <p id={errorId} role="alert" className="text-sm text-state-danger">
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
