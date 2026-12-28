import { Link } from '@tanstack/react-router';

import { Chip } from '@/components/ui/Chip';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { TagLine } from '@/components/tags/TagLine';
import { categoryChipVariant } from '@/lib/categoryChip';
import { formatLedgerDate } from '@/lib/dates';
import { formatCurrency, formatSignedAmount } from '@/lib/money';
import { cn } from '@/lib/cn';
import type { ReportLine } from '@/types/report';

import { NoRate } from '../home/Money';
import { rowLinkClass } from '../structure/rowStyles';
import { GroupName } from './GroupName';
import { pathNameParts } from './groupLabel';

/**
 * One report line's cells, shared by the drill-down panel and the Transactions
 * report, so a transaction reads the same in both (ADR-0117 D1 and D5): its date with the tax
 * date entered under it, its payee linking to its account's register with the row
 * focused (TaggedTransactionsPage's precedent), its memo and tags as that register
 * shows them, its category as the register's chip, and its amount in its own
 * currency with what the report counted in the reporting one under it.
 */

/** The posted day, and under it the tax date when one was entered (as the register's sub-label). */
export function LineDate({ line }: { line: ReportLine }) {
    return (
        <>
            <span className="block whitespace-nowrap">{formatLedgerDate(line.postedAt)}</span>
            {line.transactedAt ? (
                <span className="block whitespace-nowrap text-[0.625rem] leading-tight text-text-subtle">
                    tax {formatLedgerDate(line.transactedAt)}
                </span>
            ) : null}
        </>
    );
}

/** The payee, opening its account's register on the row, and the memo that register shows under it. */
export function LinePayee({ ledgerId, line }: { ledgerId: string; line: ReportLine }) {
    return (
        <>
            <Link
                to="/ledgers/$ledgerId/accounts/$accountId"
                params={{ ledgerId, accountId: line.accountId }}
                search={{ focus: line.headerId }}
                className={cn(rowLinkClass(), 'block')}
            >
                {line.payee ?? '—'}
            </Link>
            {line.memo ? <span className="block truncate text-[0.6875rem] text-text-muted">{line.memo}</span> : null}
        </>
    );
}

/**
 * The category as the register's chip, under its whole path when the ledger's paths
 * are read; a transfer as the account on the other side, the way the money went
 * ("Transfer →" or "Transfer ←" and that account). A split's line says
 * so beside it, and its tags are under it.
 *
 * A line that names no other side shows the register's empty slot, a transfer too: the
 * server sends a brokerage's buy or sell that way, its other side being the brokerage's
 * own Holdings account, which its register leaves out of the same slot (ADR-0028). Which
 * side a line names is the server's rule; this draws what the line names.
 */
export function LineCategory({ line, paths, names, systemIds, inline = false }: {
    line: ReportLine;
    /** Every account's and category's whole path, by id; undefined until read. */
    paths: ReadonlyMap<string, string> | undefined;
    /** Every account's and category's own name, by id: what its path ends in; undefined until read. */
    names: ReadonlyMap<string, string> | undefined;
    /** The ledger's system categories, whose chip is neutral. */
    systemIds: ReadonlySet<string>;
    /** The Split mark beside the chip rather than under it, as the wider list has room for. */
    inline?: boolean;
}) {
    const transfer = line.kind === 'Transfer';
    const id = line.counterpartyAccountId;
    const lead = transfer ? `Transfer ${line.amount < 0 ? '→' : '←'} ` : '';
    // A name cut short keeps its leaf whole and loses its parents first, as a chart's
    // label does (GroupName). The server sends the whole path, so where the parents end
    // is read from the ledger's accounts: the path, and the name it ends in. The path is
    // never cut at its last "/", since a name may hold one. Until the accounts are read
    // the server's name is shown whole, as one.
    const path = id === null ? undefined : paths?.get(id);
    const own = id === null ? undefined : names?.get(id);
    const label = path !== undefined && own !== undefined ? pathNameParts(path, own, lead)
        : line.counterpartyAccountName === null ? null
            : { parents: [], leaf: `${lead}${line.counterpartyAccountName}` };
    const variant = categoryChipVariant(
        line.counterpartyAccountName,
        transfer ? 'bank' : 'category',
        id,
        id !== null && systemIds.has(id),
    );
    const split = line.isSplit ? <Chip className="shrink-0">Split</Chip> : null;
    return (
        <>
            <span className={cn('flex min-w-0 gap-1', inline ? 'items-center' : 'flex-col items-start')}>
                {label === null ? <span className="text-text-subtle">—</span> : (
                    <Chip variant={variant} className="max-w-full truncate">
                        <GroupName parts={label} />
                    </Chip>
                )}
                {split}
            </span>
            <TagLine tags={line.tags} inset />
        </>
    );
}

/** The paying account leg's status, as the register's badge; nothing between two categories. */
export function LineStatus({ line }: { line: ReportLine }) {
    if (line.isPending) return <StatusBadge status="pending" />;
    if (line.status === null) return null;
    return <StatusBadge status={line.status} />;
}

/**
 * The amount in the line's own currency and, when that is not the currency the
 * figures are counted in, the converted amount under it: what the report counted
 * (the converted amount, then "counted"), or "no rate" where the rate is missing. `signed` is the
 * register's way (money out in red, the Transactions report); unsigned is the
 * report's sign, uncoloured (a drill, where an expense is positive under Expenses).
 */
export function LineAmount({ line, countedIn, taxDates, signed = false, touch = false }: {
    line: ReportLine;
    /** The currency the figures beside the list are in. */
    countedIn: string;
    /** The report reads tax dates: a rate is the tax date's, else the posted day's. */
    taxDates: boolean;
    signed?: boolean;
    /** The phone's line card: the counted amount under it at the phone's 13px note size. */
    touch?: boolean;
}) {
    const format = signed ? formatSignedAmount : formatCurrency;
    const own = format(line.amount, line.currencyCode);
    // The rate a missing conversion needed: into the counted currency, on the day the
    // report groups the line by (ADR-0116; ADR-0104 D5).
    const missing = [{
        fromCurrency: line.currencyCode,
        toCurrency: countedIn,
        date: taxDates ? line.taxDate : line.postedAt.slice(0, 10),
        reason: 'rate_unavailable' as const,
    }];
    return (
        <>
            <span className={cn('block whitespace-nowrap', signed && line.amount < 0 && 'text-state-danger')}>{own}</span>
            {line.currencyCode !== countedIn ? (
                <span className={cn('block whitespace-nowrap text-text-subtle', touch ? 'text-[0.8125rem]' : 'text-[0.6875rem]')}>
                    {line.convertedAmount === null
                        ? <NoRate missing={missing} />
                        : <>{format(line.convertedAmount, countedIn)} counted</>}
                </span>
            ) : null}
        </>
    );
}
