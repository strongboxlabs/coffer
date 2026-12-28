import { useState } from 'react';
import { useParams } from '@tanstack/react-router';
import { ChevronDown, ChevronRight } from 'lucide-react';

import { EmptyStateInline } from '@/components/ui/EmptyState';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { Panel, PanelBody } from '@/components/ui/Panel';
import { cn } from '@/lib/cn';
import { errorMessage } from '@/lib/errorMessage';
import {
    errorSourceLabel, familyClass, formatRelative, ledgerOperationLabel, statusClass, summarizeLedgerOperation,
    triggerLabel, whoLabel,
} from '@/lib/ledgerOperationDisplay';
import type { LedgerOperationSummary, SyncErrorDto, SyncRunDetail } from '@/lib/types';

import { PhoneChoiceSheet } from '../../home/phone/PhoneChoiceSheet';
import { PhoneFieldScope } from '../../phone/PhoneFieldScope';
import { PickerRow } from '../../register/investment/phone/editor/PickerRow';
import { DAYS_OPTIONS, PROVIDER_OPTIONS, errorAccount, promotionFigure, runDetailModel } from '../activityModel';
import { useActivity, useRunDetail } from '../useActivity';

const NOTE = PHONE_FIELD_TEXT.note;

/**
 * Settings, Activity on a phone (ADR-0135 D1): the desktop panel's other drawing over `useActivity`
 * and `useRunDetail`. A log, read-only: it reports what ran and acts on nothing.
 *
 * The intro, then Provider and Period as 48px picker rows over choice sheets (the desktop's options in
 * its order: "All operations", "Last 3 days"), the run count, and the runs as cards: the kind label, the
 * operation and, for a feed sync, the connection's name, the status pill, when, by whom and how, and the
 * summary line. A run with something behind its line (errors, cleared pending charges, a failure) is a
 * 44px toggle that opens its detail in place; the detail is read only once it is opened.
 */
export function ActivityPhone() {
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const {
        provider, setProvider, days, setDays, runsQuery, runs, runCount, connectionNameOf,
    } = useActivity(ledgerId);
    const [picking, setPicking] = useState<'provider' | 'period' | null>(null);

    return (
        <PhoneFieldScope>
            <div className="space-y-4">
                <header className="space-y-1">
                    <h2 className="text-base font-semibold">Activity</h2>
                    <p className={cn('text-text-muted', NOTE)}>
                        Every operation on this ledger — bank syncs, file &amp;
                        Moneydance imports, a Demo&apos;s examples, price refreshes, and
                        snapshot restores — newest first.
                    </p>
                </header>

                <div className="space-y-3">
                    <PickerRow
                        label="Provider"
                        value={PROVIDER_OPTIONS.find((o) => o.value === provider)?.label ?? null}
                        placeholder=""
                        pending={false}
                        onOpen={() => setPicking('provider')}
                    />
                    <PickerRow
                        label="Period"
                        value={DAYS_OPTIONS.find((o) => o.value === days)?.label ?? null}
                        placeholder=""
                        pending={false}
                        onOpen={() => setPicking('period')}
                    />
                    <p className={cn('text-right font-mono tabular-nums text-text-muted', NOTE)}>{runCount} runs</p>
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
                {runsQuery.isError && runs === undefined ? null : runsQuery.isPending ? (
                    <Panel>
                        <PanelBody>
                            <p className="text-sm text-text-subtle">Loading…</p>
                        </PanelBody>
                    </Panel>
                ) : !runs || runs.length === 0 ? (
                    <Panel>
                        <EmptyStateInline
                            className="py-10"
                            message="No activity in this period."
                            hint="Try a wider period or a different provider."
                        />
                    </Panel>
                ) : (
                    <ul className="space-y-2">
                        {runs.map((r) => (
                            <RunCard key={r.id} run={r} ledgerId={ledgerId} connectionName={connectionNameOf(r)} />
                        ))}
                    </ul>
                )}
            </div>

            {picking === 'provider' ? (
                <PhoneChoiceSheet
                    title="Provider"
                    options={PROVIDER_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
                    value={provider}
                    onPick={(v) => { setProvider(v); setPicking(null); }}
                    onClose={() => setPicking(null)}
                />
            ) : null}
            {picking === 'period' ? (
                <PhoneChoiceSheet
                    title="Period"
                    options={DAYS_OPTIONS.map((o) => ({ value: String(o.value), label: o.label }))}
                    value={String(days)}
                    onPick={(v) => { setDays(Number(v)); setPicking(null); }}
                    onClose={() => setPicking(null)}
                />
            ) : null}
        </PhoneFieldScope>
    );
}

/** One run: its line, and for a run with something behind it a toggle that opens the detail in place. */
function RunCard({
    run, ledgerId, connectionName,
}: {
    run: LedgerOperationSummary;
    ledgerId: string;
    connectionName: string | undefined;
}) {
    const { expandable, expanded, toggle, detailQuery } = useRunDetail(ledgerId, run);

    const line = (
        <>
            <span
                className={cn(
                    'mt-0.5 flex-none rounded px-1.5 py-0.5 text-[0.625rem] font-semibold uppercase tracking-wider',
                    familyClass(run.family),
                )}
            >
                {run.family}
            </span>
            <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="break-words text-[0.9375rem] font-medium">
                        {ledgerOperationLabel(run.providerKey)}
                        {connectionName ? <span className="font-normal text-text-muted"> · {connectionName}</span> : null}
                    </span>
                    <span
                        className={cn(
                            'rounded-full px-1.5 py-0.5 text-[0.625rem] font-semibold uppercase tracking-wider',
                            statusClass(run.status),
                        )}
                    >
                        {run.status}
                    </span>
                </div>
                <p className={cn('text-text-subtle', NOTE)}>
                    {formatRelative(run.startedAt)} · {whoLabel(run.triggeredByUserId)} · {triggerLabel(run.triggeredVia)}
                </p>
                <p className="text-[0.9375rem] text-text-muted">
                    {summarizeLedgerOperation(run)}
                    {run.errorCount > 0 ? (
                        <span className="ml-1 text-state-danger">
                            · {run.errorCount} error{run.errorCount === 1 ? '' : 's'}
                        </span>
                    ) : null}
                </p>
            </div>
            {expandable ? (
                expanded
                    ? <ChevronDown className="mt-1 size-icon-md flex-none text-text-subtle" aria-hidden />
                    : <ChevronRight className="mt-1 size-icon-md flex-none text-text-subtle" aria-hidden />
            ) : null}
        </>
    );

    return (
        <li className="rounded border border-border bg-surface">
            {expandable ? (
                <button
                    type="button"
                    onClick={toggle}
                    aria-expanded={expanded}
                    className="flex min-h-control-44px w-full items-start gap-3 px-3 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
                >
                    {line}
                </button>
            ) : (
                <div className="flex items-start gap-3 px-3 py-3">{line}</div>
            )}
            {expanded && expandable ? (
                <div className={cn('space-y-2 border-t border-border/60 bg-surface-muted/20 px-3 py-3', NOTE)}>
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

/** What an opened run recorded: its failure line, its errors by source, and the pending charges it cleared. */
function RunDetail({ detail }: { detail: SyncRunDetail }) {
    const { failure, errors, groups, sameAmount, changed, empty } = runDetailModel(detail);
    return (
        <>
            {failure ? <p className="text-state-danger">{failure}</p> : null}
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
                                    <li key={`${e.code}-${idx}`} className="break-words">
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
            {empty ? <p className="text-text-subtle">No further details were recorded for this run.</p> : null}
        </>
    );
}

/** An error's message, led by the account it is about when the run names one. */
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
