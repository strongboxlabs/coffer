import { useId, useState, type ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { ChevronDown, ChevronRight } from 'lucide-react';

import { Chip } from '@/components/ui/Chip';
import { cn } from '@/lib/cn';
import { formatCurrency } from '@/lib/money';
import type { RateUnavailable } from '@/lib/types';
import { REGISTER_START } from '@/lib/useWindowedRegister';
import type { BalanceAccountRow, BalancesResult } from '@/types/report';

import { NoRate } from '../../home/Money';
import { useLeaveSheets } from '../../phone/GoToLeave';
import { TouchFrame } from '../phone/PhoneDataTable';
import { TOUCH_ROW } from '../phone/touchTable';
import { groupLabel } from './balancesModel';

const HEAD = 'sticky top-0 z-10 border-b border-border bg-surface-muted px-2 py-1 text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted';
const FIGURE = 'whitespace-nowrap border-b border-border px-2 py-1 text-right font-mono tabular-nums';
const NOT_COUNTED = 'Not in net worth';

/** A figure, or "no rate" naming the rate it needed. */
function Amount({ amount, currency, missing }: { amount: number | null; currency: string; missing?: readonly RateUnavailable[] }) {
    if (amount === null) return <NoRate missing={missing ?? []} />;
    return <>{formatCurrency(amount, currency)}</>;
}

/** What a balance or an account's name opens. */
const registerHint = (asOf: string) => `Open register on ${asOf}`;

/** A link or a fold button on a touch table: as tall as its 44px row. */
const TOUCH_TARGET = 'inline-flex min-h-control-44px items-center';

/**
 * The register of an account, landing on the last transaction counted at the date. A
 * name (the panel's) says where it goes in its title; a balance (the report's) is
 * outlined while pointed at or focused and says it beside itself, as every report's
 * figure does (`hint`).
 */
function RegisterLink({ ledgerId, row, asOf, className, hint, touch, inSheet, children }: {
    ledgerId: string;
    row: BalanceAccountRow;
    asOf: string;
    className?: string;
    /** A touch table's link is 44px tall and has no hover hint. */
    touch: boolean;
    /** In a sheet: the link gives the sheet's history entry back before it navigates. */
    inSheet: boolean;
    hint?: { id: string; shown: boolean; onShow: (shown: boolean) => void };
    children: ReactNode;
}) {
    const leave = useLeaveSheets();
    return (
        <Link
            to="/ledgers/$ledgerId/accounts/$accountId"
            params={{ ledgerId, accountId: row.accountId }}
            // The register's arrival anchor: the last transaction the balance counts, or,
            // for an opening balance, which counts none, the register's start (ADR-0118 D4).
            search={{ focus: row.lastHeaderId ?? REGISTER_START }}
            title={hint === undefined ? registerHint(asOf) : undefined}
            onClick={inSheet ? leave : undefined}
            aria-describedby={hint?.shown ? hint.id : undefined}
            onMouseEnter={hint ? () => hint.onShow(true) : undefined}
            onMouseLeave={hint ? () => hint.onShow(false) : undefined}
            onFocus={hint ? () => hint.onShow(true) : undefined}
            onBlur={hint ? () => hint.onShow(false) : undefined}
            className={cn(
                hint === undefined
                    ? 'rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'
                    : 'rounded-sm outline-offset-2 hover:outline-2 hover:outline-accent focus-visible:outline-2 focus-visible:outline-accent',
                touch && TOUCH_TARGET,
                className,
            )}
        >
            {children}
        </Link>
    );
}

/**
 * Every account's balance on one date, under its type or folder with the group's
 * subtotal on the group's row, net worth last (ADR-0118). The Account balances report
 * draws it whole, each group folding to its row and each balance opening the
 * account's register at the date; the panel a Net worth point opens draws it plain
 * (ADR-0118 D4), each account's name opening its register.
 *
 * An account net worth leaves out is listed in its group and marked: its group's
 * subtotal counts it, as the sidebar's does, and the net worth row does not. Each
 * account's balance is in its own currency; subtotals and net worth are in the
 * result's. Every figure is the server's.
 *
 * `touch` is the phone's drawing (ADR-0135 D2): 44px rows, group headings and links, and no hover hint.
 * The report's table sits in a card (`PhoneDataTable`: two columns fit, so it draws no scroller); the
 * panel's runs edge to edge inside its sheet. `scrollClassName` is the desktop's scroll box and is not
 * used with it.
 */
export function BalancesTable({ ledgerId, result, variant, label, scrollClassName, touch = false, inSheet = false }: {
    ledgerId: string;
    result: BalancesResult;
    /** The report's table (folding groups, balances as links) or the panel's (names as links). */
    variant: 'report' | 'panel';
    /** The table's name. */
    label: string;
    scrollClassName?: string;
    touch?: boolean;
    /** The table is drawn in a sheet: a register link leaves it through the sheet's history entry. */
    inSheet?: boolean;
}) {
    const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
    const hintId = useId();
    // The balance pointed at or focused: it says what it opens.
    const [hinted, setHinted] = useState<string | null>(null);
    const c = result.currencyCode;
    const report = variant === 'report';
    // A touch cell adds no vertical padding: its 44px link or fold button is the row, and padding
    // beside it would make the row taller than its target.
    const flush = touch && 'py-0';
    const toggle = (key: string) => setFolded((f) => {
        const next = new Set(f);
        if (next.has(key)) next.delete(key); else next.add(key);
        return next;
    });

    return (
        <TouchFrame touch={touch && report} label={label} watch={result.groups.length}>
        <div className={cn('relative', touch ? undefined : scrollClassName)}>
            <table aria-label={label} className={cn('w-full border-collapse', report ? 'text-xs' : touch ? 'text-base' : 'text-sm')}>
                <thead>
                    <tr className={touch ? TOUCH_ROW : undefined}>
                        <th scope="col" className={cn(HEAD, 'w-full text-left', !report && 'pl-4')}>Account</th>
                        <th scope="col" className={cn(HEAD, 'text-right', !report && 'pr-4')}>Balance</th>
                    </tr>
                </thead>
                <tbody>
                    {result.groups.map((g, gi) => {
                        const name = groupLabel(g, result.grouping);
                        const key = g.key ?? `none-${gi}`;
                        const isFolded = report && folded.has(key);
                        return [
                            <tr key={`g-${key}`} className={touch ? cn(report ? undefined : 'bg-surface-muted', TOUCH_ROW) : report ? undefined : 'bg-surface-muted'}>
                                <th
                                    scope="row"
                                    className={cn('border-b border-border py-1 pr-2 text-left font-semibold text-text', report ? (touch ? 'pl-2' : 'pl-0') : 'pl-4', flush)}
                                >
                                    {report ? (
                                        <button
                                            type="button"
                                            aria-expanded={!isFolded}
                                            className={cn(
                                                'inline-flex items-center gap-1 rounded-sm text-left hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                                                touch && 'min-h-control-44px',
                                            )}
                                            onClick={() => toggle(key)}
                                        >
                                            {/* Folding is the screen's: paper shows the rows as they are. */}
                                            {isFolded
                                                ? <ChevronRight aria-hidden data-print="hide" className="size-icon-xs text-text-subtle" />
                                                : <ChevronDown aria-hidden data-print="hide" className="size-icon-xs text-text-subtle" />}
                                            {name}
                                        </button>
                                    ) : name}
                                </th>
                                <td className={cn(FIGURE, 'font-semibold text-text', !report && 'pr-4', flush)}>
                                    <Amount amount={g.subtotal} currency={c} missing={g.rateUnavailable} />
                                </td>
                            </tr>,
                            ...(isFolded ? [] : g.accounts.map((a) => (
                                <tr key={a.accountId} className={touch ? TOUCH_ROW : undefined}>
                                    <th
                                        scope="row"
                                        className={cn(
                                            'border-b border-border py-1 pr-2 text-left font-normal text-text',
                                            report ? 'pl-5' : 'pl-8',
                                            flush,
                                        )}
                                    >
                                        {report ? a.name : (
                                            <RegisterLink ledgerId={ledgerId} row={a} asOf={result.asOf} className="text-accent" touch={touch} inSheet={inSheet}>
                                                {a.name}
                                            </RegisterLink>
                                        )}
                                        {!report && !a.countsInNetWorth ? <Chip className="ml-2">{NOT_COUNTED}</Chip> : null}
                                        {/* Closed: listed because it held a balance on the date. */}
                                        {!a.isActive ? <span className="ml-1.5 text-[0.625rem] font-normal text-text-subtle">inactive</span> : null}
                                    </th>
                                    <td className={cn(FIGURE, a.countsInNetWorth ? 'text-text' : 'text-text-muted', report && 'relative', !report && 'pr-4', flush)}>
                                        {/* On the page's ground, not a panel's: the neutral chip's ground is
                                            the dark page's own colour, so it takes the hover ground there. */}
                                        {report && !a.countsInNetWorth ? <Chip className="mr-2 bg-surface-hover font-sans">{NOT_COUNTED}</Chip> : null}
                                        {report ? (
                                            <>
                                                <RegisterLink
                                                    ledgerId={ledgerId}
                                                    row={a}
                                                    asOf={result.asOf}
                                                    touch={touch}
                                                    inSheet={inSheet}
                                                    hint={{
                                                        id: hintId,
                                                        shown: hinted === a.accountId && !touch,
                                                        onShow: (shown) => setHinted((h) => (shown ? a.accountId : h === a.accountId ? null : h)),
                                                    }}
                                                >
                                                    <Amount amount={a.balance} currency={a.currencyCode} missing={a.rateUnavailable} />
                                                </RegisterLink>
                                                {hinted === a.accountId && !touch ? (
                                                    <span
                                                        id={hintId}
                                                        role="tooltip"
                                                        className="pointer-events-none absolute top-full right-0 z-30 mt-1 whitespace-nowrap rounded border border-border bg-surface px-1.5 py-0.5 text-left font-sans text-[0.6875rem] font-normal leading-[1rem] text-text shadow-sm"
                                                    >
                                                        {registerHint(result.asOf)}
                                                    </span>
                                                ) : null}
                                            </>
                                        ) : (
                                            <Amount amount={a.balance} currency={a.currencyCode} missing={a.rateUnavailable} />
                                        )}
                                    </td>
                                </tr>
                            ))),
                        ];
                    })}
                    <tr className={touch ? TOUCH_ROW : undefined}>
                        <th
                            scope="row"
                            className={cn('border-t border-border-strong py-1.5 pr-2 text-left font-semibold text-text', report ? (touch ? 'pl-2' : 'pl-0') : 'pl-4', flush)}
                        >
                            Net worth
                        </th>
                        <td className={cn(FIGURE, 'border-t border-b-0 border-border-strong py-1.5 font-semibold text-text', !report && 'pr-4', flush)}>
                            <Amount amount={result.netWorth} currency={c} missing={result.rateUnavailable} />
                        </td>
                    </tr>
                </tbody>
            </table>
        </div>
        </TouchFrame>
    );
}
