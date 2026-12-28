import { Link } from '@tanstack/react-router';

import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { cn } from '@/lib/cn';
import { formatLedgerDate, formatLedgerDateCompact } from '@/lib/dates';
import type { ReportLine } from '@/types/report';

import { useLeaveSheets } from '../../phone/GoToLeave';
import { LineAmount, LineCategory } from '../ReportLineCells';

const NOTE = PHONE_FIELD_TEXT.note;

/**
 * One transaction of a report as a phone card (ADR-0135): the desktop's line cells (`ReportLineCells`)
 * laid out for a thumb, and nothing recomputed. Its date at the left with the tax date under it when one
 * was entered, its payee a 44px link to the account's register with the row focused (the desktop's
 * link), its amount at the right in its own currency with what the report counted under it, the
 * category as the register's chip with its whole path and its tags, and the account it sits in.
 * A memo is its own line, because a phone has no hover to hold it.
 *
 * `drill` is the lines behind a figure (the report's sign, no status): the date leads. Otherwise it is
 * the Transactions report's line: the status badge leads, the amount is the register's signed one, and
 * the account and date close the card. `inSheet` makes the payee leave the sheet it is in, giving its
 * history entry back first (`useLeaveSheets`), so the register is one step from the report.
 * `pair` is the side of a transfer's pair the line is, drawn as the desktop draws it: the pair shares a
 * tint and a rule down the left edge, and its second line joins the first with a dashed rule.
 */
export function ReportLineCard({
    ledgerId, line, countedIn, taxDates, paths, names, systemIds, drill = false, inSheet = false, pair = null,
}: {
    ledgerId: string;
    line: ReportLine;
    /** The currency the figures beside the list are counted in. */
    countedIn: string;
    /** The report reads tax dates. */
    taxDates: boolean;
    paths: ReadonlyMap<string, string> | undefined;
    names: ReadonlyMap<string, string> | undefined;
    systemIds: ReadonlySet<string>;
    drill?: boolean;
    inSheet?: boolean;
    pair?: 'first' | 'second' | null;
}) {
    const leave = useLeaveSheets();
    const payee = (
        <Link
            to="/ledgers/$ledgerId/accounts/$accountId"
            params={{ ledgerId, accountId: line.accountId }}
            search={{ focus: line.headerId }}
            onClick={inSheet ? leave : undefined}
            className={cn(
                'inline-flex min-h-control-44px min-w-0 items-center break-words rounded-sm text-base text-accent',
                'hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
            )}
        >
            {line.payee ?? '—'}
        </Link>
    );
    const status = line.isPending ? 'pending' : line.status;
    const date = (
        <span className={cn('tabular-nums text-text-muted', NOTE)}>
            {formatLedgerDateCompact(line.postedAt)}
            {line.transactedAt ? (
                <span className="block text-[0.625rem] leading-[1.3] text-text-subtle">tax {formatLedgerDateCompact(line.transactedAt)}</span>
            ) : null}
        </span>
    );
    const counted = line.countedTag ? (
        <span className={cn('block break-words text-text-muted', NOTE)}>Counted under {line.countedTag.name}</span>
    ) : null;
    const memo = line.memo ? <span className={cn('block break-words text-text-muted', NOTE)}>{line.memo}</span> : null;

    return (
        <li
            data-transfer-pair={pair ?? undefined}
            className={cn(
                // The lines behind a figure are flat rows in their sheet; the Transactions report's are
                // cards, a transfer's two sides one card cut by a dashed rule.
                drill ? 'border-b border-border/50 px-4 py-1.5' : 'rounded border border-border bg-surface px-3 py-1.5',
                pair !== null && 'bg-surface-muted shadow-[inset_3px_0_0_var(--color-border-strong)]',
                pair === 'first' && 'rounded-b-none border-b-0',
                pair === 'second' && '-mt-2 rounded-t-none border-t border-dashed',
            )}
        >
            <div className={cn('flex items-start', drill ? 'gap-2' : 'gap-3')}>
                {drill ? (
                    // A width of its own, so the payees stand in one column whatever the date and its tax line
                    // measure (as the budget sheet's lines do).
                    <div className="mt-3 w-fixed-52px shrink-0">{date}</div>
                ) : status === null ? <span aria-hidden className="mt-2.5 size-control-26px shrink-0" /> : (
                    <span className="mt-2.5 shrink-0"><StatusBadge status={status} size="phone" /></span>
                )}
                <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-3">
                        {payee}
                        <span className="mt-2.5 shrink-0 text-right font-mono text-base tabular-nums text-text">
                            <LineAmount line={line} countedIn={countedIn} taxDates={taxDates} signed={!drill} touch />
                        </span>
                    </div>
                    <div className="flex flex-col items-start gap-1">
                        <LineCategory line={line} paths={paths} names={names} systemIds={systemIds} inline />
                    </div>
                    {counted}
                    {memo}
                    {drill ? <span className={cn('block break-words text-text-muted', NOTE)}>{line.accountName}</span> : (
                        <div className={cn('mt-1 flex items-baseline justify-between gap-3 text-text-muted', NOTE)}>
                            <span className="min-w-0 break-words">{line.accountName}</span>
                            <span className="shrink-0 font-mono tabular-nums">
                                {formatLedgerDate(line.postedAt)}
                                {line.transactedAt ? (
                                    <span className="font-sans text-text-subtle"> tax {formatLedgerDateCompact(line.transactedAt)}</span>
                                ) : null}
                            </span>
                        </div>
                    )}
                </div>
            </div>
        </li>
    );
}
