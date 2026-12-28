import { Link } from '@tanstack/react-router';

import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import {
    familyClass,
    formatRelative,
    ledgerOperationLabel,
    statusClass,
    summarizeLedgerOperation,
} from '@/lib/ledgerOperationDisplay';
import type { LedgerOperationSummary } from '@/lib/types';

import { PHONE_ROW_LINK } from './phoneParts';

/**
 * One run of Imports & refreshes on a phone: the desktop's facts in two lines, the whole row a link
 * to the Activity log it summarises. The first line says what ran (its family badge and name) and
 * how it ended; the second what it did and how long ago, at the phone's 13px note size.
 */
export function PhoneActivityRow({ run, ledgerId }: { run: LedgerOperationSummary; ledgerId: string }) {
    return (
        <li>
            <Link
                to="/ledgers/$ledgerId/settings"
                params={{ ledgerId }}
                search={{ tab: 'activity' }}
                className={cn(PHONE_ROW_LINK, 'flex-col items-stretch justify-center gap-0.5')}
            >
                <span className="flex items-center justify-between gap-3">
                    <span className="flex min-w-0 items-center gap-2">
                        <span className={`rounded px-1.5 py-0.5 text-[0.625rem] font-semibold uppercase tracking-wider ${familyClass(run.family)}`}>
                            {run.family}
                        </span>
                        <span className="truncate">{ledgerOperationLabel(run.providerKey)}</span>
                    </span>
                    <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[0.625rem] font-semibold uppercase tracking-wider ${statusClass(run.status)}`}>
                        {run.status}
                    </span>
                </span>
                <span className={cn('flex items-center justify-between gap-3 text-text-muted', PHONE_FIELD_TEXT.note)}>
                    <span className="min-w-0 truncate font-mono tabular-nums">{summarizeLedgerOperation(run)}</span>
                    <span className="shrink-0 text-text-subtle">{formatRelative(run.startedAt)}</span>
                </span>
            </Link>
        </li>
    );
}
