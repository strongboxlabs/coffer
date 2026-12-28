import { ChevronDown, ChevronRight } from 'lucide-react';

import { errorMessage } from '@/lib/errorMessage';
import type { LedgerOperationSummary, SyncErrorDto, SyncRunDetail } from '@/lib/types';
import {
    errorSourceLabel,
    familyClass,
    formatRelative,
    ledgerOperationLabel,
    statusClass,
    summarizeLedgerOperation,
    triggerLabel,
    whoLabel,
} from '@/lib/ledgerOperationDisplay';
import { EmptyStateInline } from '@/components/ui/EmptyState';
import { Panel, PanelBody } from '@/components/ui/Panel';

import {
    DAYS_OPTIONS,
    PROVIDER_OPTIONS,
    errorAccount,
    promotionFigure,
    runDetailModel,
} from './activityModel';
import { useActivity, useRunDetail } from './useActivity';

/**
 * THIS PANEL IS A LOG. It reports what ran; it does not act on it.
 *
 * No "Undo this import" affordance here. `undo-import` has exactly one caller —
 * the import dialog — so the undo lives only as long as that dialog stays open.
 * True, and not a reason to put an irreversible hard-delete of transactions
 * inside an audit log.
 *
 * Two things are wrong with it here. A log is read-only by nature: a destructive
 * control in a list of past events is a category error, and the one place a
 * reader does not expect to lose data. And the context is worst there — in the
 * import modal you have just seen what landed, whereas here you are looking at
 * a row from days ago summarised in one line.
 *
 * Undo belongs in ImportFileDialog, where it already is. If reaching it after
 * the dialog closes is a real need, that is a feature to design, not an
 * affordance to bolt onto the log.
 */

/**
 * Settings → Activity (ADR-0069 nav swap; was the standalone `/activity` page,
 * ADR-0055 slice C). Ledger-wide ledger-operation timeline — every ingest
 * (SimpleFIN / OFX / QIF / Moneydance import, and a Demo's examples, ADR-0115
 * D3), quote refresh, and snapshot restore, newest first, filterable by
 * operation + recency. Defaults to all
 * operations / last 3 days.
 *
 * Section-heading Settings-tab layout (the shared idiom): an <h2> + description
 * header, then the filter row + the operations list below.
 */
export function ActivityPanel({ ledgerId }: { ledgerId: string }) {
    const {
        provider, setProvider, days, setDays, runsQuery, runs, runCount, connectionNameOf,
    } = useActivity(ledgerId);

    return (
        <div className="space-y-4">
            <header className="space-y-1">
                <h2 className="text-base font-semibold">Activity</h2>
                <p className="text-sm text-text-muted">
                    Every operation on this ledger — bank syncs, file &amp;
                    Moneydance imports, a Demo&apos;s examples, price refreshes, and
                    snapshot restores — newest first.
                </p>
            </header>

            <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-1.5 text-sm">
                    <span className="text-text-muted">Provider</span>
                    <select
                        value={provider}
                        onChange={(e) => setProvider(e.target.value)}
                        className="rounded border border-border bg-surface px-2 py-1 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                        {PROVIDER_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>
                                {o.label}
                            </option>
                        ))}
                    </select>
                </label>
                <label className="flex items-center gap-1.5 text-sm">
                    <span className="text-text-muted">Period</span>
                    <select
                        value={days}
                        onChange={(e) => setDays(Number(e.target.value))}
                        className="rounded border border-border bg-surface px-2 py-1 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                        {DAYS_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>
                                {o.label}
                            </option>
                        ))}
                    </select>
                </label>
                <span className="ml-auto whitespace-nowrap font-mono text-[0.6875rem] tabular-nums text-text-muted">
                    {runCount} runs
                </span>
            </div>

            {runsQuery.isError ? (
                <Panel className="border-state-danger/40 bg-state-danger-soft">
                    <PanelBody>
                        <p role="alert" className="text-sm text-state-danger">
                            {errorMessage(runsQuery.error, 'Could not load activity.')}
                        </p>
                    </PanelBody>
                </Panel>
            ) : null}

            {/* A read that failed with nothing loaded says so above and draws no list: "No activity in this
                period." would claim an empty answer the page never had. */}
            {runsQuery.isError && runs === undefined ? null : (
                <Panel>
                    {runsQuery.isPending ? (
                        <PanelBody>
                            <p className="text-sm text-text-subtle">Loading…</p>
                        </PanelBody>
                    ) : !runs || runs.length === 0 ? (
                        <EmptyStateInline
                            className="py-10"
                            message="No activity in this period."
                            hint="Try a wider period or a different provider."
                        />
                    ) : (
                        <ul className="divide-y divide-border/60">
                            {runs.map((r) => (
                                <ActivityRow
                                    key={r.id}
                                    run={r}
                                    ledgerId={ledgerId}
                                    connectionName={connectionNameOf(r)}
                                />
                            ))}
                        </ul>
                    )}
                </Panel>
            )}
        </div>
    );
}


function ActivityRow({
    run,
    ledgerId,
    connectionName,
}: {
    run: LedgerOperationSummary;
    ledgerId: string;
    connectionName: string | undefined;
}) {
    const { expandable, expanded, toggle, detailQuery } = useRunDetail(ledgerId, run);

    const line = (
        <>
            <span
                className={
                    'mt-0.5 rounded px-1.5 py-0.5 text-[0.625rem] font-semibold uppercase tracking-wider ' +
                    familyClass(run.family)
                }
            >
                {run.family}
            </span>
            <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="font-medium">
                        {ledgerOperationLabel(run.providerKey)}
                        {connectionName ? (
                            <span className="font-normal text-text-muted"> · {connectionName}</span>
                        ) : null}
                    </span>
                    <span
                        className={
                            'rounded-full px-1.5 py-0.5 text-[0.625rem] font-semibold uppercase tracking-wider ' +
                            statusClass(run.status)
                        }
                    >
                        {run.status}
                    </span>
                    <span className="text-[0.6875rem] text-text-subtle">
                        {formatRelative(run.startedAt)} · {whoLabel(run.triggeredByUserId)} ·{' '}
                        {triggerLabel(run.triggeredVia)}
                    </span>
                </div>
                <div className="mt-0.5 text-text-muted">
                    {summarizeLedgerOperation(run)}
                    {run.errorCount > 0 ? (
                        <span className="ml-1 text-state-danger">
                            · {run.errorCount} error{run.errorCount === 1 ? '' : 's'}
                        </span>
                    ) : null}
                </div>
            </div>
            {expandable ? (
                expanded ? (
                    <ChevronDown className="mt-1 size-icon-xs shrink-0 text-text-subtle" aria-hidden />
                ) : (
                    <ChevronRight className="mt-1 size-icon-xs shrink-0 text-text-subtle" aria-hidden />
                )
            ) : null}
        </>
    );

    return (
        <li className="text-sm">
            {expandable ? (
                <button
                    type="button"
                    onClick={toggle}
                    aria-expanded={expanded}
                    className="flex w-full items-start gap-3 px-4 py-2.5 text-left hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
                >
                    {line}
                </button>
            ) : (
                <div className="flex items-start gap-3 px-4 py-2.5">{line}</div>
            )}
            {expanded && expandable ? (
                <div className="space-y-2 border-t border-border/60 bg-surface-muted/20 px-4 py-2.5 text-[0.8125rem]">
                    {detailQuery.isPending ? (
                        <p className="text-text-subtle">Loading…</p>
                    ) : detailQuery.isError ? (
                        <p role="alert" className="text-state-danger">
                            {errorMessage(detailQuery.error, 'Could not load the details.')}
                        </p>
                    ) : (
                        <RunDetail detail={detailQuery.data} />
                    )}
                </div>
            ) : null}
        </li>
    );
}

function RunDetail({ detail }: { detail: SyncRunDetail }) {
    const { failure, errors, groups, sameAmount, changed, empty } = runDetailModel(detail);
    return (
        <>
            {failure ? (
                <p className="text-state-danger">{failure}</p>
            ) : null}
            {errors.length > 0 ? (
                <div>
                    <p className="font-medium text-text-muted">Errors:</p>
                    {groups.map((group) => (
                        <div key={group.source ?? ''}>
                            {group.source !== null ? (
                                <p className="mt-1.5 font-semibold text-text-muted">{errorSourceLabel(group.source)}</p>
                            ) : null}
                            <ul className="ml-4 list-disc">
                                {group.errors.map((e, idx) => (
                                    <li key={`${e.code}-${idx}`}>
                                        <span className="font-mono">{e.code}</span> — <ErrorText error={e} />
                                    </li>
                                ))}
                            </ul>
                        </div>
                    ))}
                </div>
            ) : null}
            {sameAmount > 0 ? (
                <p className="text-text-muted">
                    {sameAmount} pending charge{sameAmount === 1 ? '' : 's'} cleared at the same amount.
                </p>
            ) : null}
            {changed.length > 0 ? (
                <div>
                    <p className="font-medium text-text-muted">Cleared at different amounts:</p>
                    <ul className="ml-4 list-disc">
                        {changed.map((p) => (
                            <li key={p.headerId}>
                                Was <strong>{promotionFigure(p.wasAmount, p.currencyCode)}</strong>,{' '}
                                cleared as{' '}
                                <strong>{promotionFigure(p.becameAmount, p.currencyCode)}</strong>
                            </li>
                        ))}
                    </ul>
                </div>
            ) : null}
            {empty ? (
                <p className="text-text-subtle">No further details were recorded for this run.</p>
            ) : null}
        </>
    );
}

/**
 * An error's message, led by the account it is about. The account is named by what the
 * server resolved, else by the feed's id for it, unless the message already carries that
 * id, as a sync's errors and older rows do.
 */
function ErrorText({ error }: { error: SyncErrorDto }) {
    const account = errorAccount(error);
    return account === null ? (
        <>{error.message}</>
    ) : (
        <>
            <span className="font-semibold">{account}</span>: {error.message}
        </>
    );
}
