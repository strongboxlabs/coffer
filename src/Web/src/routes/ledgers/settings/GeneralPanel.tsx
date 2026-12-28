import { type ReactNode, type RefObject } from 'react';

import { Link } from '@tanstack/react-router';

import { ApiError } from '@/lib/api';
import type { LedgerConsistencyReport, ProjectionConsistency, ConsistencyMismatch } from '@/lib/types';
import type { UnfitAmountAdvisory } from '@/lib/types/ledger';
import { errorMessage } from '@/lib/errorMessage';
import { formatLedgerDate, formatLedgerDateTime } from '@/lib/dates';
import { formatCurrency, formatShares } from '@/lib/money';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { FieldLabel } from '@/components/ui/FieldLabel';
import { Input } from '@/components/ui/Input';
import { NoRate } from '../home/Money';
import { Panel, PanelBody, PanelHead } from '@/components/ui/Panel';
import { PendingLabel } from '@/components/ui/PendingLabel';
import { PendingScope } from '@/components/ui/pending';
import { useRowRemovalFocus } from '@/components/ui/rowRemovalFocus';

import { ReportingCurrencyPanel } from './ReportingCurrencyPanel';
import {
    CURRENCY_UNCONFIRMED,
    mismatchDetail,
    mismatchTarget,
    notRepairedReason,
    outOfStepWords,
    projectionLabel,
    repairEffect,
    unfitReasonText,
    unfitTarget,
} from './settingsModel';
import { useGeneralSettings } from './useGeneralSettings';

/**
 * Settings → General. Ledger-level administration:
 *   • Identity — rename (stubbed; the rename API isn't built yet).
 *   • Maintenance — verify + heal balances (live). Moved here from the
 *     Bank feeds tab: drift can come from any writer, so the sweep is a
 *     ledger-wide maintenance action, not a feed-specific one.
 *   • Danger zone — delete the ledger (stubbed; the delete API isn't
 *     built yet).
 *
 * Rename / Delete are intentionally disabled placeholders so the shape of
 * the surface is visible; they wire up once their endpoints exist (ADR-0037).
 *
 * The state and the writes are `useGeneralSettings`'s, which the phone's General reads too; the
 * words and link targets of the report are `settingsModel`'s. This is the desktop drawing.
 */
export function GeneralPanel({ ledgerId }: { ledgerId: string }) {
    const {
        ledger, isOwner, canEdit,
        name: effectiveName, setName, trimmedName, nameChanged, nameRef,
        renameMutation, renameError,
        setConfirmingDelete, confirmingDelete, deleteMutation, deleteError,
        report, unreportedRepair, unreportedLabel, notRepaired, unresolvedDrift,
        consistencyMutation, repairMutation,
        checkButtonRef, reportHandOff,
    } = useGeneralSettings(ledgerId);

    return (
        <div className="space-y-4">
            <header className="space-y-1">
                <h2 className="text-base font-semibold">General</h2>
                <p className="text-sm text-text-muted">
                    {isOwner
                        ? 'Ledger identity, reporting currency, maintenance, and the danger zone.'
                        : 'Ledger identity, reporting currency, and maintenance.'}
                </p>
            </header>
            <Panel>
                <PanelHead>
                    <span className="font-medium">Ledger name</span>
                </PanelHead>
                {isOwner ? (
                <PanelBody className="space-y-3">
                    <div>
                        <FieldLabel htmlFor="ledger-name">Name</FieldLabel>
                        <Input
                            ref={nameRef}
                            id="ledger-name"
                            className="mt-1"
                            value={effectiveName}
                            pending={renameMutation.isPending}
                            onChange={(e) => setName(e.target.value)}
                        />
                    </div>
                    {renameError ? (
                        <p role="alert" className="text-sm text-state-danger">
                            {renameError}
                        </p>
                    ) : null}
                    <div className="flex items-center justify-between gap-3">
                        <p className="text-xs text-text-subtle">Only an owner can rename this ledger.</p>
                        <Button
                            type="button"
                            variant="secondary"
                            disabled={trimmedName.length === 0 || !nameChanged}
                            pending={renameMutation.isPending}
                            fallbackFocusRef={nameRef}
                            onClick={() => renameMutation.mutate(trimmedName)}
                            pendingLabel="Saving…"
                        >
                            Rename
                        </Button>
                    </div>
                </PanelBody>
                ) : (
                    // The name, read: nothing to change it with.
                    <PanelBody>
                        <p className="text-sm" data-ledger-name>{ledger?.name ?? ''}</p>
                    </PanelBody>
                )}
            </Panel>

            <ReportingCurrencyPanel ledgerId={ledgerId} />

            <Panel>
                <PanelHead>
                    <span className="font-medium">Maintenance</span>
                </PanelHead>
                <PanelBody className="space-y-3">
                    {/* Check consistency and every Repair exclude each other: a check that
                        began while a repair rewrote would read the ledger partway through
                        the rewrite, and its report, answering after the repair, would
                        replace what the repair answered. One group, so a press of either
                        holds the other from the press (pending.ts). */}
                    <PendingScope>
                    {/* Only while unresolved. Repeating a finding the log has since
                        called healthy would train the reader to dismiss the banner,
                        which is the same way the original alert stopped landing. */}
                    {unresolvedDrift ? (
                        <div
                            role="status"
                            className="rounded border border-state-warning/40 bg-state-warning-soft p-3 text-sm text-state-warning"
                        >
                            <p className="font-medium">
                                A consistency check reported drift on{' '}
                                <time dateTime={unresolvedDrift.occurredAt}>
                                    {formatLedgerDateTime(unresolvedDrift.occurredAt)}
                                </time>
                                , and nothing has reported it healthy since.
                            </p>
                            <p className="mt-1 text-xs">
                                {unresolvedDrift.summary} Run the check to see which
                                figures disagree{canEdit ? ' — each one it names can be repaired from here' : ''}.
                            </p>
                        </div>
                    ) : null}
                    <div className="flex items-start justify-between gap-3">
                        <p className="text-sm text-text-muted">
                            Compare every stored figure with what it is derived
                            from: the running balances, holdings and cost basis,
                            realized gains, posting counts, prices from trades and
                            memos and tags shown against the transactions, each
                            brokerage&apos;s holdings currency against the
                            brokerage&apos;s own, and the currency of each fetched
                            price against the one Yahoo Finance names; and look for
                            the reminder auto-post job wherever a reminder is set to
                            auto-post. It reports what disagrees and changes no
                            figure; the Overview shows what it found.
                        </p>
                        {/* It waits on a repair in flight too, as every Repair waits on
                            the one in flight; Checking… is its own check's. */}
                        <Button
                            ref={checkButtonRef}
                            type="button"
                            variant="secondary"
                            className="shrink-0"
                            onClick={() => consistencyMutation.mutate()}
                            pending={consistencyMutation.isPending || repairMutation.isPending}
                        >
                            <PendingLabel
                                pending={consistencyMutation.isPending}
                                label="Check consistency"
                                pendingLabel="Checking…"
                            />
                        </Button>
                    </div>
                    {consistencyMutation.isError ? (
                        <p role="alert" className="text-sm text-state-danger">
                            {errorMessage(
                                consistencyMutation.error,
                                'Could not check consistency.',
                            )}
                        </p>
                    ) : null}
                    {report ? (
                        <ConsistencySummary
                            ledgerId={ledgerId}
                            report={report}
                            canEdit={canEdit}
                            onRepair={(projection) => repairMutation.mutate(projection)}
                            repairing={
                                repairMutation.isPending
                                    ? repairMutation.variables ?? null
                                    : null
                            }
                            containerRef={reportHandOff}
                            checkRef={checkButtonRef}
                        />
                    ) : null}
                    {notRepaired !== null ? (
                        <NotRepairedList projection={notRepaired.projection} items={notRepaired.items} ledgerId={ledgerId} />
                    ) : null}
                    {unreportedRepair !== null ? (
                        <p role="status" className="text-sm text-text-muted">
                            {unreportedRepair.outcome === 'unchecked' ? (
                                <>
                                    Repaired {unreportedLabel}.
                                    The check after the repair did not finish, so what still
                                    disagrees is not known until the ledger is checked again.
                                </>
                            ) : unreportedRepair.outcome === 'failed' ? (
                                <>
                                    The repair of {unreportedLabel.toLowerCase()} did not
                                    finish, and part of it may stand. Check consistency
                                    shows what still disagrees.
                                </>
                            ) : (
                                <>
                                    No answer came back from the repair of{' '}
                                    {unreportedLabel.toLowerCase()}. It may still be running,
                                    and it is recorded when it finishes. Check consistency
                                    shows where things stand.
                                </>
                            )}
                        </p>
                    ) : null}
                    {/* A check in flight has taken away the report or the status this
                        error stood beside, so the error goes in the render that draws
                        Checking…; the check resets the repair when it answers. */}
                    {repairMutation.isError && !consistencyMutation.isPending ? (
                        <p role="alert" className="text-sm text-state-danger">
                            {repairMutation.error instanceof ApiError
                                && repairMutation.error.code === 'consistency-repair-needs-yahoo' ? (
                                <>
                                    This repair asks Yahoo Finance for each security&apos;s
                                    currency, and Yahoo Finance is off for you on this ledger.
                                    Nothing was changed. Turn it on in{' '}
                                    <Link
                                        to="/ledgers/$ledgerId/settings"
                                        params={{ ledgerId }}
                                        search={{ tab: 'quotes' }}
                                        className="font-medium underline underline-offset-2 hover:opacity-80"
                                    >
                                        Quotes
                                    </Link>
                                    , then repair again.
                                </>
                            ) : (
                                errorMessage(
                                    repairMutation.error,
                                    'Could not repair.',
                                )
                            )}
                        </p>
                    ) : null}
                    </PendingScope>
                </PanelBody>
            </Panel>

            {isOwner ? (
            <Panel className="border-state-danger/30">
                <PanelHead>
                    <span className="font-medium text-state-danger">Danger zone</span>
                </PanelHead>
                <PanelBody className="space-y-3">
                    <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                            <p className="text-sm font-medium">Delete this ledger</p>
                            <p className="mt-0.5 text-xs text-text-subtle">
                                Permanently removes the ledger and{' '}
                                <strong>all</strong> its accounts, transactions,
                                securities, backups, and history. This can't be
                                undone.
                            </p>
                        </div>
                        <Button
                            type="button"
                            variant="danger"
                            className="shrink-0"
                            pending={deleteMutation.isPending}
                            onClick={() => setConfirmingDelete(true)}
                        >
                            Delete ledger
                        </Button>
                    </div>
                    {deleteError ? (
                        <p role="alert" className="text-sm text-state-danger">
                            {deleteError}
                        </p>
                    ) : null}
                </PanelBody>
            </Panel>
            ) : null}

            <ConfirmDialog
                open={confirmingDelete}
                title="Delete this ledger?"
                variant="danger"
                confirmLabel="Delete ledger"
                requireTypedConfirmation={ledger?.name}
                isConfirming={deleteMutation.isPending}
                body={
                    <>
                        This permanently deletes{' '}
                        <span className="font-medium text-text">{ledger?.name}</span>{' '}
                        and everything in it — accounts, transactions, securities,
                        snapshots, and backups. It cannot be undone.
                    </>
                }
                onConfirm={() => deleteMutation.mutate()}
                onCancel={() => setConfirmingDelete(false)}
            />
        </div>
    );
}

/**
 * What an unhealthy row counts, after its label (the words are `outOfStepWords`'s): "N of M
 * disagree", or the one sentence for the reminder auto-post job.
 */
function outOfStep(p: ProjectionConsistency): ReactNode {
    const words = outOfStepWords(p);
    if (words.kind === 'job') return <>{words.text}</>;
    return (
        <>
            <strong>{words.count}</strong> of {words.checked} {words.rest}
        </>
    );
}

/**
 * The scope of a finding, linked to where it can be judged (`mismatchTarget` says where, or that
 * nothing can show it).
 */
function MismatchScope({ ledgerId, m }: { ledgerId: string; m: ConsistencyMismatch }) {
    const target = mismatchTarget(m);
    switch (target.kind) {
        case 'register':
            return (
                <Link
                    to="/ledgers/$ledgerId/accounts/$accountId"
                    params={{ ledgerId, accountId: target.accountId }}
                    search={target.search}
                    className="underline underline-offset-2 hover:opacity-80"
                >
                    {m.scope}
                </Link>
            );
        case 'security':
            return (
                <Link
                    to="/ledgers/$ledgerId/securities/$securityId"
                    params={{ ledgerId, securityId: target.securityId }}
                    className="underline underline-offset-2 hover:opacity-80"
                >
                    {m.scope}
                </Link>
            );
        default:
            return <>{m.scope}</>;
    }
}

/**
 * The consistency report, one row per projection, each with its own repair.
 *
 * Every projection the report names is repairable — showing a problem with no way
 * to fix it leaves the damage unrepaired while ad-hoc SQL is written to look at
 * it. Repair appears only where something disagrees, so
 * it is never the first button anyone presses.
 *
 * Only for a reader who can write (`canEdit`). The server refuses anyone else's repair
 * before it rewrites anything, so a viewer is shown what disagrees, and neither a Repair
 * button nor what one would do.
 *
 * `containerRef` goes on the report itself, so the panel hands focus on when the report
 * goes holding it. `checkRef` is Check consistency, where focus goes when the last Repair
 * goes while the report stays.
 */
function ConsistencySummary({
    ledgerId,
    report,
    canEdit,
    onRepair,
    repairing,
    containerRef,
    checkRef,
}: {
    ledgerId: string;
    report: LedgerConsistencyReport;
    canEdit: boolean;
    onRepair: (projection: string) => void;
    repairing: string | null;
    containerRef: (el: HTMLElement | null) => void;
    checkRef: RefObject<HTMLElement | null>;
}) {
    // A repair that heals its projection keeps the row and takes its Repair away, with
    // the row's list of what disagrees. Focus goes from the Repair, or a link in that list,
    // to the next Repair drawn, else the previous one, else Check consistency (ADR-0023 §L).
    // The hook is here, not in the panel: this render takes a Repair away while the report
    // stays, and when the report goes this component goes with it, its layout effect does
    // not run, and only the panel's hand-off applies.
    const repairable = canEdit
        ? report.projections.filter((p) => !p.healthy).map((p) => p.projection)
        : [];
    const repairControl = useRowRemovalFocus(repairable, checkRef);
    return (
        <div ref={containerRef} className="space-y-2">
            {report.projections.map((p: ProjectionConsistency) => {
                const label = projectionLabel(p.projection);
                const tone = p.healthy
                    ? 'border-state-success/40 bg-state-success-soft text-state-success'
                    : 'border-state-warning/40 bg-state-warning-soft text-state-warning';
                return (
                    <div key={p.projection} className={`rounded border p-3 text-sm ${tone}`}>
                        <div className="flex items-start justify-between gap-3">
                            <div>
                                <p className="font-medium">
                                    {label} —{' '}
                                    {p.healthy ? (
                                        <>
                                            healthy, <strong>{p.checked}</strong> checked
                                        </>
                                    ) : (
                                        outOfStep(p)
                                    )}
                                </p>
                                {!p.healthy && p.mismatches.length > 0 ? (
                                    <>
                                        {/* Every disagreement the report returned,
                                            not a sample of five. Someone deciding
                                            whether to repair is deciding about ALL
                                            of them, and "…and 1 more" hides the one
                                            that might be the reason not to — the
                                            list is already bounded server-side.
                                            Scrolls rather than growing forever. */}
                                        <ul
                                            ref={canEdit ? repairControl(p.projection, 'companion') : undefined}
                                            className="mt-1 max-h-fixed-256px space-y-0.5 overflow-y-auto text-xs"
                                        >
                                            {p.mismatches.map((m: ConsistencyMismatch, i: number) => (
                                                <li key={`${m.scope}-${m.field}-${i}`}>
                                                    <MismatchScope ledgerId={ledgerId} m={m} />{' '}
                                                    · {m.field}
                                                    {mismatchDetail(m)}
                                                </li>
                                            ))}
                                        </ul>
                                        {p.mismatches.some((m) => m.reason === CURRENCY_UNCONFIRMED) ? (
                                            <p className="mt-1 text-xs">
                                                Not confirmed: prices fetched before Coffer read
                                                each quote&apos;s currency were all recorded as USD,
                                                and Yahoo Finance has not named this
                                                security&apos;s currency since.
                                            </p>
                                        ) : null}
                                        {p.mismatchedCount > p.mismatches.length ? (
                                            <p className="mt-1 text-xs">
                                                Showing {p.mismatches.length} of{' '}
                                                {p.mismatchedCount}.
                                                {canEdit ? ' Repair fixes all of them, not only the ones listed.' : null}
                                            </p>
                                        ) : null}
                                        {canEdit ? (
                                            <p className="mt-2 text-xs">
                                                {repairEffect(p.projection)}
                                            </p>
                                        ) : null}
                                    </>
                                ) : null}

                            </div>
                            {!p.healthy && canEdit ? (
                                <Button
                                    ref={repairControl(p.projection)}
                                    type="button"
                                    variant="secondary"
                                    className="shrink-0"
                                    onClick={() => onRepair(p.projection)}
                                    pending={repairing !== null}
                                >
                                    {/* Every Repair waits on the one in flight; Repairing… is that one's. */}
                                    <PendingLabel
                                        pending={repairing === p.projection}
                                        label={`Repair ${label.toLowerCase()}`}
                                        pendingLabel="Repairing…"
                                    />
                                </Button>
                            ) : null}
                        </div>
                    </div>
                );
            })}

            {/* A FINDING without a repair (FU-097): warning-toned like the
                projections above, but with no button, because what is wrong is a
                purchase the data does not contain. Each row opens the register
                where the sale is, which is where it gets fixed. */}
            {report.oversold.length > 0 ? (
                <div className="rounded border border-state-warning/40 bg-state-warning-soft p-3 text-sm text-state-warning">
                    <p className="font-medium">
                        Positions sold beyond what they held —{' '}
                        <strong>{report.oversold.length}</strong>
                    </p>
                    <p className="mt-1 text-xs">
                        A sale took more shares than the account held at the time. The
                        gain on those shares is booked at zero cost, so it is
                        overstated. Correct the sale, or enter the purchase it is
                        missing. There is no repair: what is missing is not in the
                        data.
                    </p>
                    <ul className="mt-2 max-h-fixed-256px space-y-0.5 overflow-y-auto text-xs">
                        {report.oversold.map((o) => (
                            <li key={`${o.accountId}-${o.securityId}`}>
                                <Link
                                    to="/ledgers/$ledgerId/accounts/$accountId"
                                    params={{ ledgerId, accountId: o.accountId }}
                                    className="underline underline-offset-2 hover:opacity-80"
                                >
                                    {o.account} · {o.security}
                                </Link>{' '}
                                · sold {formatShares(o.sharesShort)} more shares than were held
                            </li>
                        ))}
                    </ul>
                </div>
            ) : null}

            {/* ADVISORY, and styled as one: neutral, below the findings, no
                count in any headline and no button. A price nothing derives may
                be perfectly correct — security_prices records THAT a trade wrote
                a row and never WHICH one, so this is inferred, and ADR-0084 D4
                keeps the price a deleted trade left behind on purpose. Reporting
                it as a defect would mark a sound ledger broken with a count of
                rows nobody can act on. */}
            {report.unbackedPrices.length > 0 ? (
                <div className="rounded border border-border bg-surface-muted p-3 text-sm">
                    <p className="font-medium text-text">Prices worth a look</p>
                    <p className="mt-1 text-xs text-text-muted">
                        These securities have prices recorded as coming from a trade,
                        but no transaction currently produces them — usually because
                        the trade was deleted or edited since. They may still be
                        correct. Open a security to see its prices; editing or
                        deleting one takes it off this list.
                    </p>
                    <ul className="mt-2 max-h-fixed-256px space-y-0.5 overflow-y-auto text-xs">
                        {report.unbackedPrices.map((u) => (
                            <li key={u.securityId}>
                                <Link
                                    to="/ledgers/$ledgerId/securities/$securityId"
                                    params={{ ledgerId, securityId: u.securityId }}
                                    className="text-accent underline underline-offset-2 hover:text-accent-hover"
                                >
                                    {u.security}
                                </Link>{' '}
                                <span className="text-text-muted">
                                    · {u.count} price{u.count === 1 ? '' : 's'}
                                    {/* Calendar dates (YYYY-MM-DD), printed as every
                                        other ledger date is. */}
                                    {u.earliest === u.latest
                                        ? ` on ${formatLedgerDate(u.earliest)}`
                                        : `, ${formatLedgerDate(u.earliest)} to ${formatLedgerDate(u.latest)}`}
                                    {/* In the reporting currency, converted; a value that
                                        needs a missing rate says so, not a figure. */}
                                    {u.holdingValue === null
                                        ? <> · still held, <NoRate missing={u.rateUnavailable} /></>
                                        : u.holdingValue <= 0
                                            ? ' · no longer held'
                                            : ` · you hold ${formatCurrency(u.holdingValue, u.currencyCode)}`}
                                </span>
                            </li>
                        ))}
                    </ul>
                </div>
            ) : null}

            {/* ADVISORIES (ADR-0114 D15), styled as the one above: neutral, no count and
                no button. A figure with more places than its currency uses, and a code no
                longer accepted, are kept as they are and keep working; an edit that makes
                one fit takes it off its list. Each line links to where that edit is made.
                Not every such figure predates each currency's own places (a restored merge
                loser after a relabel is one that does not), so the text does not say when
                it was saved. */}
            {(report.unfitAmounts ?? []).length > 0 ? (
                <div className="rounded border border-border bg-surface-muted p-3 text-sm">
                    <p className="font-medium text-text">Amounts with more decimals than their currency</p>
                    <p className="mt-1 text-xs text-text-muted">
                        These have more places than their currency uses. They are kept as they
                        are. Editing one to fit its currency takes it off this list.
                    </p>
                    <ul className="mt-2 max-h-fixed-256px space-y-0.5 overflow-y-auto text-xs">
                        {(report.unfitAmounts ?? []).map((u, i) => (
                            <li key={`${u.kind}-${u.accountId}-${u.headerId ?? u.month ?? u.reminderId ?? ''}-${i}`}>
                                <UnfitAmountLink ledgerId={ledgerId} item={u} />
                                {/* A category line the Category amounts repair cannot set
                                    says why, muted, after where it is. */}
                                {unfitReasonText(u) !== null ? (
                                    <>
                                        {' '}
                                        <span className="text-text-muted">· {unfitReasonText(u)}</span>
                                    </>
                                ) : null}
                            </li>
                        ))}
                    </ul>
                </div>
            ) : null}
            {(report.refusedCurrencies ?? []).length > 0 ? (
                <div className="rounded border border-border bg-surface-muted p-3 text-sm">
                    <p className="font-medium text-text">Currencies Coffer no longer accepts</p>
                    <p className="mt-1 text-xs text-text-muted">
                        These are kept in a code that is not an ISO 4217 currency Coffer
                        accepts. They keep working at 2 decimals, as before. Pick an accepted
                        currency in the account&apos;s settings to change one; a new account
                        cannot use these codes.
                    </p>
                    <ul className="mt-2 max-h-fixed-256px space-y-0.5 overflow-y-auto text-xs">
                        {(report.refusedCurrencies ?? []).map((c) => (
                            <li key={`${c.kind}-${c.accountId ?? ''}-${c.currencyCode}`}>
                                {c.kind === 'account' && c.accountId !== null ? (
                                    <Link
                                        to="/ledgers/$ledgerId/accounts"
                                        params={{ ledgerId }}
                                        search={{ edit: c.accountId }}
                                        className={ADVISORY_LINK}
                                    >
                                        {c.account ?? '—'} · {c.currencyCode}
                                    </Link>
                                ) : (
                                    // The ledger's own: its Reporting currency is on this page.
                                    <span className="text-text-muted">Reporting currency · {c.currencyCode}</span>
                                )}
                            </li>
                        ))}
                    </ul>
                </div>
            ) : null}
        </div>
    );
}

/** An advisory line's link: the look of the unbacked prices' links. */
const ADVISORY_LINK = 'text-accent underline underline-offset-2 hover:text-accent-hover';

/**
 * One line of "Amounts with more decimals than their currency" (ADR-0114 D15), linked to
 * where its figure is edited (`unfitTarget` says where).
 */
function UnfitAmountLink({ ledgerId, item }: { ledgerId: string; item: UnfitAmountAdvisory }) {
    const target = unfitTarget(item);
    switch (target.kind) {
        case 'register':
            return (
                <Link
                    to="/ledgers/$ledgerId/accounts/$accountId"
                    params={{ ledgerId, accountId: target.accountId }}
                    search={target.search}
                    className={ADVISORY_LINK}
                >
                    {target.text}
                </Link>
            );
        case 'account-editor':
            return (
                <Link
                    to="/ledgers/$ledgerId/accounts"
                    params={{ ledgerId }}
                    search={{ edit: target.accountId }}
                    className={ADVISORY_LINK}
                >
                    {target.text}
                </Link>
            );
        case 'budget':
            return target.month !== null ? (
                <Link
                    to="/ledgers/$ledgerId/budget"
                    params={{ ledgerId }}
                    search={{ month: target.month }}
                    className={ADVISORY_LINK}
                >
                    {target.text}
                </Link>
            ) : (
                <Link to="/ledgers/$ledgerId/budget" params={{ ledgerId }} className={ADVISORY_LINK}>
                    {target.text}
                </Link>
            );
        case 'reminder':
            return (
                <Link
                    to="/ledgers/$ledgerId/reminders"
                    params={{ ledgerId }}
                    search={target.search}
                    className={ADVISORY_LINK}
                >
                    {target.text}
                </Link>
            );
        default:
            return <span className="text-text-muted">{target.text}</span>;
    }
}

/**
 * What a repair could not rewrite, each with why (ProjectionRepairResult.notRepaired):
 * only the quote currencies' repair names any (ADR-0114 D5). Warning-toned like a
 * finding, because each one still disagrees; the next check lists it again.
 */
function NotRepairedList({ projection, items, ledgerId }: {
    projection: string;
    items: readonly ConsistencyMismatch[];
    ledgerId: string;
}) {
    const label = projectionLabel(projection);
    return (
        <div role="status" className="rounded border border-state-warning/40 bg-state-warning-soft p-3 text-sm text-state-warning">
            <p className="font-medium">
                {label} — <strong>{items.length}</strong> not repaired
            </p>
            <ul className="mt-1 max-h-fixed-256px space-y-0.5 overflow-y-auto text-xs">
                {items.map((m, i) => (
                    <li key={`${m.securityId ?? m.scope}-${i}`}>
                        {m.securityId ? (
                            <Link
                                to="/ledgers/$ledgerId/securities/$securityId"
                                params={{ ledgerId, securityId: m.securityId }}
                                className="underline underline-offset-2 hover:opacity-80"
                            >
                                {m.scope}
                            </Link>
                        ) : (
                            m.scope
                        )}{' '}
                        · {notRepairedReason(m)}
                    </li>
                ))}
            </ul>
        </div>
    );
}
