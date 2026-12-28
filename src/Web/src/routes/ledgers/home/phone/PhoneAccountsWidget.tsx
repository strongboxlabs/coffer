import { Link } from '@tanstack/react-router';

import { SkeletonRows } from '@/components/ui/Skeleton';
import { accountTypeMeta } from '@/lib/accountTypes';
import type { OverviewAccountGroup } from '@/lib/types';

import { useHome, useWidgetFrame } from '../homeContext';
import { Money } from '../Money';
import { useOverview } from '../queries';
import { WidgetError } from '../WidgetPanel';
import { PhoneWidgetPanel } from './PhoneWidgetPanel';
import { PHONE_ROW_LINK } from './phoneParts';

/**
 * Accounts on a phone: the desktop widget's groups, subtotals and words, each account row one
 * link at least 44px tall. A subtotal is in the ledger's reporting currency and reads "no rate"
 * when a rate it needs is missing; each account stays in its own currency.
 */
export function PhoneAccountsWidget() {
    const home = useHome();
    const frame = useWidgetFrame();
    const includeInactive = frame.settings.includeInactive === true;
    const overview = useOverview(home.ledgerId, home.today);

    const link = (
        <Link to="/ledgers/$ledgerId/accounts" params={{ ledgerId: home.ledgerId }} className="text-xs font-medium text-accent hover:underline">
            Manage accounts →
        </Link>
    );
    if (overview.isError) {
        return <PhoneWidgetPanel title="Accounts" link={link}><WidgetError what="accounts" error={overview.error} onRetry={() => void overview.refetch()} /></PhoneWidgetPanel>;
    }
    if (!overview.data) {
        return <PhoneWidgetPanel title="Accounts" link={link}><SkeletonRows rows={5} label="Loading accounts" /></PhoneWidgetPanel>;
    }
    const groups = overview.data.accountGroups
        .map((g) => ({ group: g, shown: g.accounts.filter((a) => includeInactive || a.isActive) }))
        .filter((g) => g.shown.length > 0);

    return (
        <PhoneWidgetPanel title="Accounts" link={link}>
            {groups.length === 0 ? (
                <p className="p-4 text-sm text-text-muted">No accounts yet.</p>
            ) : (
                <div className="divide-y divide-border">
                    {groups.map((g) => (
                        <Group key={g.group.accountType} group={g.group} shown={g.shown} currency={overview.data.currencyCode} />
                    ))}
                </div>
            )}
        </PhoneWidgetPanel>
    );
}

function Group({ group, shown, currency }: {
    group: OverviewAccountGroup;
    shown: OverviewAccountGroup['accounts'];
    currency: string;
}) {
    const home = useHome();
    const meta = accountTypeMeta(group.accountType);
    const Icon = meta.icon;
    return (
        <div>
            <div className="flex items-center gap-2 bg-surface-muted/30 px-4 py-1.5 text-[0.6875rem] font-semibold uppercase tracking-wider text-text-muted">
                <Icon className="size-icon-sm" aria-hidden />
                <span>{meta.label}</span>
                <Money
                    amount={group.subtotal}
                    currency={currency}
                    tone="fixed"
                    rateUnavailable={group.rateUnavailable}
                    className="ml-auto font-normal"
                />
            </div>
            <ul aria-label={meta.label} className="divide-y divide-border/60">
                {shown.map((a) => (
                    <li key={a.id}>
                        <Link
                            to="/ledgers/$ledgerId/accounts/$accountId"
                            params={{ ledgerId: home.ledgerId, accountId: a.id }}
                            className={PHONE_ROW_LINK}
                        >
                            <span className="min-w-0 flex-1 truncate" title={a.name}>
                                {a.name}
                                {a.isActive ? null : <span className="ml-2 text-xs text-text-muted">closed</span>}
                            </span>
                            <Money amount={a.balance} currency={a.currencyCode} tone="fixed" rateUnavailable={a.rateUnavailable} className="text-xs font-normal" />
                        </Link>
                    </li>
                ))}
            </ul>
        </div>
    );
}
