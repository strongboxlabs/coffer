import { Link } from '@tanstack/react-router';

import { cn } from '@/lib/cn';
import type { SecuritySummary } from '@/lib/types';

import { DASH, catalogCardFigures } from '../securityFigures';

/**
 * One security of the catalog on a phone: three lines, in the desktop's own columns and faces, and
 * the whole card a link to the security's page (the desktop's row click, and its name link).
 *
 * Line one is the ticker (medium) and the name, with the amount (market value) at the right in
 * mono. Line two is the asset class in the desktop's caps caption (underscores as spaces) and the
 * CUSIP at the right in mono, so the column the desktop sorts by stays on the card. Line three, at
 * 13px, is the total quantity and the latest price. "Qty" and "Price" are the phone's shortening of
 * the desktop's column heads "Total qty" and "Latest price": there is no room on a card for the
 * longer words. A figure with nothing to print is the dash the desktop prints. An inactive
 * security is muted, as the desktop's row is.
 *
 * Every figure comes from `catalogCardFigures`, the one place the catalog's numbers are formatted
 * (the price in its own currency, the amount at that currency's places).
 */
export function CatalogCard({ ledgerId, security }: { ledgerId: string; security: SecuritySummary }) {
    const f = catalogCardFigures(security);
    return (
        <Link
            to="/ledgers/$ledgerId/securities/$securityId"
            params={{ ledgerId, securityId: security.id }}
            className={cn(
                'block rounded border border-border bg-surface px-3 py-2.5',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                security.isActive ? 'text-text' : 'text-text-subtle',
            )}
        >
            <span className="flex items-baseline justify-between gap-3 text-[0.9375rem]">
                <span className="min-w-0 truncate">
                    <span className="font-medium">{f.ticker ?? DASH}</span>
                    {' '}
                    {f.name}
                </span>
                <span className="flex-none font-mono tabular-nums">{f.amount}</span>
            </span>
            <span className="mt-0.5 flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate text-[0.75rem] uppercase tracking-wider text-text-muted">
                    {f.assetClass}
                </span>
                <span className="flex-none font-mono text-[0.75rem] tabular-nums text-text-muted">
                    {f.cusip ?? DASH}
                </span>
            </span>
            <span className="mt-0.5 flex items-baseline justify-between gap-3 text-[0.8125rem] text-text-muted">
                <span>
                    Qty <span className="font-mono tabular-nums">{f.quantity}</span>
                </span>
                <span>
                    Price <span className="font-mono tabular-nums">{f.price}</span>
                </span>
            </span>
        </Link>
    );
}
