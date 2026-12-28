import { useState, type ReactNode, type RefObject } from 'react';
import { Link } from '@tanstack/react-router';
import { ChevronRight } from 'lucide-react';

import { Button } from '@/components/ui/Button';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { PendingLabel } from '@/components/ui/PendingLabel';
import { useRowRemovalFocus } from '@/components/ui/rowRemovalFocus';
import { cn } from '@/lib/cn';
import { formatLedgerDate } from '@/lib/dates';
import { formatCurrency, formatShares } from '@/lib/money';
import type { LedgerConsistencyReport, ProjectionConsistency } from '@/lib/types';
import type { UnfitAmountAdvisory } from '@/lib/types/ledger';

import { NoRate } from '../../home/Money';
import {
    notRepairedReason,
    outOfStepWords,
    projectionLabel,
    repairEffect,
    unfitReasonText,
    unfitTarget,
} from '../settingsModel';
import type { NotRepaired } from '../useGeneralSettings';
import { MismatchSheet } from './MismatchSheet';

const NOTE = PHONE_FIELD_TEXT.note;
const WARNING_CARD = 'rounded border border-state-warning/40 bg-state-warning-soft p-3 text-sm text-state-warning';
const NEUTRAL_CARD = 'rounded border border-border bg-surface-muted p-3 text-sm';
const LINK = 'underline underline-offset-2 hover:opacity-80';
const ADVISORY_LINK = 'text-accent underline underline-offset-2 hover:text-accent-hover';
/** A list line of a card: tall enough to read and to tap the link in. */
const LINE = 'py-2';

/** What an unhealthy row counts after its label (the words are `outOfStepWords`'s), the count in bold. */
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
 * The consistency report on a phone (ADR-0135), the desktop's `ConsistencySummary` in
 * cards: one per projection in the order the report names them, with the projection's name and its
 * healthy or out-of-step line. An out-of-step one has a 44px "Show N mismatches" row that opens the
 * findings in a tall sheet (`MismatchSheet`), then, for a reader who can repair, what Repair will do
 * at 13px and Repair itself (48px). Then the findings that have no repair: positions sold beyond what
 * they held, and the advisories (prices worth a look, amounts with more decimals than their currency,
 * currencies Coffer no longer accepts), each in the desktop's words.
 *
 * A viewer reads the report and is offered no Repair, as on the desktop (the server refuses one
 * before it rewrites anything). `containerRef` goes on the report, so the page hands focus on when
 * the report goes holding it; `checkRef` is Check consistency, where focus goes when the last Repair
 * goes while the report stays.
 */
export function ConsistencyReportPhone({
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
    /** The projection whose Repair is in flight; every other Repair waits for it. */
    repairing: string | null;
    containerRef: (el: HTMLElement | null) => void;
    checkRef: RefObject<HTMLElement | null>;
}) {
    // The projection whose findings sheet is open.
    const [shown, setShown] = useState<string | null>(null);
    // A repair that heals its projection keeps the card and takes its Repair away, with the row that
    // lists what disagreed: focus goes to the next Repair drawn, else the previous, else Check
    // consistency (ADR-0023 §L). The row that opens the findings is the card's companion.
    const repairable = canEdit
        ? report.projections.filter((p) => !p.healthy).map((p) => p.projection)
        : [];
    const repairControl = useRowRemovalFocus(repairable, checkRef);
    const open = report.projections.find((p) => p.projection === shown) ?? null;
    const unfit = report.unfitAmounts ?? [];
    const refused = report.refusedCurrencies ?? [];

    return (
        <div ref={containerRef} className="space-y-3">
            {report.projections.map((p) => {
                const label = projectionLabel(p.projection);
                const tone = p.healthy
                    ? 'border-state-success/40 bg-state-success-soft text-state-success'
                    : 'border-state-warning/40 bg-state-warning-soft text-state-warning';
                return (
                    <div key={p.projection} className={cn('rounded border p-3 text-sm', tone)}>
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
                                <button
                                    ref={canEdit ? repairControl(p.projection, 'companion') : undefined}
                                    type="button"
                                    aria-haspopup="dialog"
                                    onClick={() => setShown(p.projection)}
                                    className="mt-2 flex min-h-control-44px w-full items-center justify-between gap-2 rounded border border-state-warning/40 bg-surface/70 px-3 text-left font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                >
                                    <span>
                                        Show {p.mismatches.length} mismatch{p.mismatches.length === 1 ? '' : 'es'}
                                    </span>
                                    <ChevronRight className="size-icon-md flex-none" aria-hidden />
                                </button>
                                {canEdit ? (
                                    <p className={cn('mt-2', NOTE)}>{repairEffect(p.projection)}</p>
                                ) : null}
                            </>
                        ) : null}
                        {!p.healthy && canEdit ? (
                            <Button
                                ref={repairControl(p.projection)}
                                type="button"
                                variant="secondary"
                                size="touch"
                                className="mt-3 w-full"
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
                );
            })}

            {/* A FINDING without a repair: warning-toned like the projections above, but with no
                button, because what is wrong is a purchase the data does not contain. */}
            {report.oversold.length > 0 ? (
                <div className={WARNING_CARD}>
                    <p className="font-medium">
                        Positions sold beyond what they held — <strong>{report.oversold.length}</strong>
                    </p>
                    <p className={cn('mt-1', NOTE)}>
                        A sale took more shares than the account held at the time. The gain on those shares is
                        booked at zero cost, so it is overstated. Correct the sale, or enter the purchase it is
                        missing. There is no repair: what is missing is not in the data.
                    </p>
                    <ul className={cn('mt-2', NOTE)}>
                        {report.oversold.map((o) => (
                            <li key={`${o.accountId}-${o.securityId}`} className={LINE}>
                                <Link
                                    to="/ledgers/$ledgerId/accounts/$accountId"
                                    params={{ ledgerId, accountId: o.accountId }}
                                    className={LINK}
                                >
                                    {o.account} · {o.security}
                                </Link>{' '}
                                · sold {formatShares(o.sharesShort)} more shares than were held
                            </li>
                        ))}
                    </ul>
                </div>
            ) : null}

            {/* ADVISORY, and styled as one: neutral, below the findings, no count in any headline and no
                button. A price nothing derives may be perfectly correct, so it is not reported as a
                defect. */}
            {report.unbackedPrices.length > 0 ? (
                <div className={NEUTRAL_CARD}>
                    <p className="font-medium text-text">Prices worth a look</p>
                    <p className={cn('mt-1 text-text-muted', NOTE)}>
                        These securities have prices recorded as coming from a trade, but no transaction
                        currently produces them — usually because the trade was deleted or edited since. They
                        may still be correct. Open a security to see its prices; editing or deleting one takes
                        it off this list.
                    </p>
                    <ul className={cn('mt-2', NOTE)}>
                        {report.unbackedPrices.map((u) => (
                            <li key={u.securityId} className={LINE}>
                                <Link
                                    to="/ledgers/$ledgerId/securities/$securityId"
                                    params={{ ledgerId, securityId: u.securityId }}
                                    className={ADVISORY_LINK}
                                >
                                    {u.security}
                                </Link>{' '}
                                <span className="text-text-muted">
                                    · {u.count} price{u.count === 1 ? '' : 's'}
                                    {u.earliest === u.latest
                                        ? ` on ${formatLedgerDate(u.earliest)}`
                                        : `, ${formatLedgerDate(u.earliest)} to ${formatLedgerDate(u.latest)}`}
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

            {unfit.length > 0 ? (
                <div className={NEUTRAL_CARD}>
                    <p className="font-medium text-text">Amounts with more decimals than their currency</p>
                    <p className={cn('mt-1 text-text-muted', NOTE)}>
                        These have more places than their currency uses. They are kept as they are. Editing one
                        to fit its currency takes it off this list.
                    </p>
                    <ul className={cn('mt-2', NOTE)}>
                        {unfit.map((u, i) => (
                            <li
                                key={`${u.kind}-${u.accountId}-${u.headerId ?? u.month ?? u.reminderId ?? ''}-${i}`}
                                className={LINE}
                            >
                                <UnfitAmountLink ledgerId={ledgerId} item={u} />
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

            {refused.length > 0 ? (
                <div className={NEUTRAL_CARD}>
                    <p className="font-medium text-text">Currencies Coffer no longer accepts</p>
                    <p className={cn('mt-1 text-text-muted', NOTE)}>
                        These are kept in a code that is not an ISO 4217 currency Coffer accepts. They keep
                        working at 2 decimals, as before. Pick an accepted currency in the account&apos;s
                        settings to change one; a new account cannot use these codes.
                    </p>
                    <ul className={cn('mt-2', NOTE)}>
                        {refused.map((c) => (
                            <li key={`${c.kind}-${c.accountId ?? ''}-${c.currencyCode}`} className={LINE}>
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

            {open !== null ? (
                <MismatchSheet
                    ledgerId={ledgerId}
                    projection={open}
                    canEdit={canEdit}
                    onClose={() => setShown(null)}
                />
            ) : null}
        </div>
    );
}

/**
 * One line of "Amounts with more decimals than their currency", linked to where its figure is edited
 * (`unfitTarget` says where).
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
 * What a repair could not rewrite, each with why: only the quote currencies' repair names any
 * (ADR-0114 D5). Warning-toned like a finding, because each one still disagrees; the next check lists
 * it again.
 */
export function NotRepairedCard({ ledgerId, notRepaired }: { ledgerId: string; notRepaired: NotRepaired }) {
    const label = projectionLabel(notRepaired.projection);
    return (
        <div role="status" className={WARNING_CARD}>
            <p className="font-medium">
                {label} — <strong>{notRepaired.items.length}</strong> not repaired
            </p>
            <ul className={cn('mt-1', NOTE)}>
                {notRepaired.items.map((m, i) => (
                    <li key={`${m.securityId ?? m.scope}-${i}`} className={LINE}>
                        {m.securityId ? (
                            <Link
                                to="/ledgers/$ledgerId/securities/$securityId"
                                params={{ ledgerId, securityId: m.securityId }}
                                className={LINK}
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
