import { Link } from '@tanstack/react-router';

import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import type { ConsistencyMismatch, ProjectionConsistency } from '@/lib/types';

import { useLeaveSheets } from '../../phone/GoToLeave';
import { PhoneSheet } from '../../register/investment/phone/PhoneSheet';
import { CURRENCY_UNCONFIRMED, mismatchDetail, mismatchTarget, projectionLabel } from '../settingsModel';

/** A finding's link: an underline, at the row's own size, as the desktop's links are. */
const LINK = 'underline underline-offset-2 hover:opacity-80';

/**
 * The scope of one finding, linked to where it can be judged (`mismatchTarget` says where, or that
 * nothing can show it). A tap leaves the sheet through `useLeaveSheets`, so the history holds the
 * page and the page it leads to, not a spare entry the sheet left behind (ADR-0135).
 */
function MismatchScope({ ledgerId, m }: { ledgerId: string; m: ConsistencyMismatch }) {
    const leave = useLeaveSheets();
    const target = mismatchTarget(m);
    switch (target.kind) {
        case 'register':
            return (
                <Link
                    to="/ledgers/$ledgerId/accounts/$accountId"
                    params={{ ledgerId, accountId: target.accountId }}
                    search={target.search}
                    onClick={leave}
                    className={LINK}
                >
                    {m.scope}
                </Link>
            );
        case 'security':
            return (
                <Link
                    to="/ledgers/$ledgerId/securities/$securityId"
                    params={{ ledgerId, securityId: target.securityId }}
                    onClick={leave}
                    className={LINK}
                >
                    {m.scope}
                </Link>
            );
        default:
            return <>{m.scope}</>;
    }
}

/**
 * What one out-of-step projection disagrees on (ADR-0135): a tall
 * sheet that lists every finding the report returned, not a sample, because whoever decides whether
 * to repair is deciding about all of them. It says "Showing X of Y" (the listed findings of the
 * projection's full count), and, where the count is more than the list, and for a reader who can
 * repair, that Repair fixes all of them. Each finding's scope links to its register or its security.
 */
export function MismatchSheet({
    ledgerId,
    projection,
    canEdit,
    onClose,
}: {
    ledgerId: string;
    projection: ProjectionConsistency;
    canEdit: boolean;
    onClose: () => void;
}) {
    const listed = projection.mismatches.length;
    return (
        <PhoneSheet title={projectionLabel(projection.projection)} tall onClose={onClose}>
            <div className="space-y-2 px-4 py-3">
                <p className={cn('text-text-muted', PHONE_FIELD_TEXT.note)}>
                    Showing {listed} of {projection.mismatchedCount}.
                    {canEdit && projection.mismatchedCount > listed
                        ? ' Repair fixes all of them, not only the ones listed.'
                        : null}
                </p>
                {projection.mismatches.some((m) => m.reason === CURRENCY_UNCONFIRMED) ? (
                    <p className={cn('text-text-muted', PHONE_FIELD_TEXT.note)}>
                        Not confirmed: prices fetched before Coffer read each quote&apos;s currency were all
                        recorded as USD, and Yahoo Finance has not named this security&apos;s currency since.
                    </p>
                ) : null}
            </div>
            <ul className="border-t border-border">
                {projection.mismatches.map((m, i) => (
                    <li
                        key={`${m.scope}-${m.field}-${i}`}
                        className="break-words border-b border-border px-4 py-3 text-sm last:border-b-0"
                    >
                        <MismatchScope ledgerId={ledgerId} m={m} /> · {m.field}
                        {mismatchDetail(m)}
                    </li>
                ))}
            </ul>
        </PhoneSheet>
    );
}
