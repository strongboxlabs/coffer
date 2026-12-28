import { Link } from '@tanstack/react-router';

import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import { formatLedgerDateCompact } from '@/lib/dates';
import { formatSignedAmount } from '@/lib/money';
import type { ReportLine } from '@/types/report';

import { PHONE_ROW_LINK } from './phoneParts';

/**
 * One line of a Transactions report tile on a phone: the desktop's facts in two lines (the date,
 * payee and signed amount; then the account at the note size), the whole row a link to its
 * register at the entry, as a Recent transactions row is.
 */
export function PhoneReportLine({ line, ledgerId }: { line: ReportLine; ledgerId: string }) {
    return (
        <li>
            <Link
                to="/ledgers/$ledgerId/accounts/$accountId"
                params={{ ledgerId, accountId: line.accountId }}
                search={{ focus: line.headerId }}
                className={cn(PHONE_ROW_LINK, 'flex-col items-stretch justify-center gap-0.5 px-0')}
            >
                <span className="flex items-baseline gap-3">
                    <span className="w-fixed-48px shrink-0 whitespace-nowrap text-xs text-text-muted">
                        {formatLedgerDateCompact(line.postedAt)}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-text">{line.payee ?? '—'}</span>
                    {/* The register's sign, in the line's own currency. */}
                    <span className={cn('shrink-0 font-mono tabular-nums', line.amount < 0 ? 'text-state-danger' : 'text-text')}>
                        {formatSignedAmount(line.amount, line.currencyCode)}
                    </span>
                </span>
                <span className={cn('flex gap-3 text-text-muted', PHONE_FIELD_TEXT.note)}>
                    <span aria-hidden className="w-fixed-48px shrink-0" />
                    <span className="min-w-0 truncate">{line.accountName}</span>
                </span>
            </Link>
        </li>
    );
}
