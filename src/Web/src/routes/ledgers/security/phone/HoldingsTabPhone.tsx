import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronRight } from 'lucide-react';

import { EmptyState } from '@/components/ui/EmptyState';
import { fetchSecurityHoldings } from '@/lib/api';
import type { RateUnavailable } from '@/lib/types';

import { holdingFigures, holdingsTotalFigures, lossClass } from '../securityFigures';
import { LotsSheet } from './LotsSheet';
import { CardFrame, FactList, PhoneFigure, PhoneLoading, PhoneReadError } from './securityPhoneParts';

/** The figures' rows sit flush, one 20px line each: the list's own 2px gap between rows is not drawn here. */
const LOT_LINES = '[&_dl]:space-y-0';

/**
 * Where the security is held today, on a phone (ADR-0135): the desktop's Holdings table as one
 * card per brokerage and a Total card, over the same read and the same figures
 * (`holdingFigures`, `holdingsTotalFigures`).
 *
 * A brokerage's card names the account (a link to its register, with its currency beside it) and,
 * at the right, a 44px "N lots" button that opens that position's lots in a sheet. Under it: Shares,
 * Avg cost, Cost basis, Value and Unrealized in the brokerage's own currency, a loss red and a gain
 * the text colour, never green. The Total card is in the reporting currency and is the server's
 * total, which equals the page's figures above; nothing is added here, so no figure mixes
 * currencies, and one that waits on a rate says "no rate" (a button naming the pair). The cards
 * keep the server's order: the desktop's column sort has no counterpart on a card.
 */
export function HoldingsTabPhone({ ledgerId, securityId, onNoRate }: {
    ledgerId: string;
    securityId: string;
    onNoRate: (missing: readonly RateUnavailable[]) => void;
}) {
    const query = useQuery({
        // Under ['security', ledgerId], which every register write refreshes.
        queryKey: ['security', ledgerId, securityId, 'holdings'],
        queryFn: () => fetchSecurityHoldings(ledgerId, securityId),
    });
    const [lotsOf, setLotsOf] = useState<string | null>(null);

    if (query.isPending) return <PhoneLoading />;
    if (query.isError) return <PhoneReadError error={query.error} fallback="Could not load where this security is held." />;
    const data = query.data;
    if (data.accounts.length === 0) return <EmptyState message="No account holds this security today." />;

    const total = holdingsTotalFigures(data);
    const opened = data.accounts.find((h) => h.accountId === lotsOf) ?? null;

    return (
        <div className="space-y-2">
            {data.accounts.map((h) => {
                const f = holdingFigures(h);
                return (
                    <CardFrame key={h.accountId}>
                        {/* The 44px link row is the card's top edge: it takes the frame's top padding as its own. */}
                        <div className="-mt-2.5 flex items-center justify-between gap-2">
                            <span className="flex min-w-0 items-baseline gap-2">
                                <Link
                                    to="/ledgers/$ledgerId/accounts/$accountId"
                                    params={{ ledgerId, accountId: h.accountId }}
                                    className="inline-flex min-h-control-44px min-w-0 items-center rounded font-medium text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                >
                                    <span className="truncate">{h.accountName}</span>
                                </Link>
                                <span className="flex-none font-mono text-[0.8125rem] text-text-muted">{f.currency}</span>
                            </span>
                            <button
                                type="button"
                                aria-label={`${h.lots.length} ${h.lots.length === 1 ? 'lot' : 'lots'} of ${h.accountName}`}
                                aria-haspopup="dialog"
                                onClick={() => setLotsOf(h.accountId)}
                                className="-mr-2 inline-flex min-h-control-44px flex-none items-center gap-0.5 rounded px-2 font-medium text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                            >
                                {h.lots.length} {h.lots.length === 1 ? 'lot' : 'lots'}
                                <ChevronRight aria-hidden className="size-icon-sm" />
                            </button>
                        </div>
                        <div className={LOT_LINES}>
                            <FactList
                                facts={[
                                    { label: 'Shares', value: f.shares },
                                    { label: 'Avg cost', value: f.avgCost },
                                    { label: 'Cost basis', value: f.costBasis },
                                    { label: 'Value', value: <PhoneFigure figure={f.value} onNoRate={onNoRate} /> },
                                    {
                                        label: 'Unrealized',
                                        value: <PhoneFigure figure={f.gain.figure} onNoRate={onNoRate} />,
                                        loss: lossClass(f.gain.tone) !== '',
                                    },
                                ]}
                            />
                        </div>
                    </CardFrame>
                );
            })}

            <CardFrame className="border-border-strong">
                <p className="mb-1 font-semibold">Total ({total.currency})</p>
                <div className={LOT_LINES}>
                    <FactList
                        facts={[
                            { label: 'Shares', value: total.shares },
                            { label: 'Avg cost', value: total.avgCost },
                            { label: 'Cost basis', value: <PhoneFigure figure={total.costBasis} onNoRate={onNoRate} /> },
                            { label: 'Value', value: <PhoneFigure figure={total.value} onNoRate={onNoRate} /> },
                            {
                                label: 'Unrealized',
                                value: <PhoneFigure figure={total.gain.figure} onNoRate={onNoRate} />,
                                loss: lossClass(total.gain.tone) !== '',
                            },
                        ]}
                    />
                </div>
            </CardFrame>

            {opened !== null ? <LotsSheet holding={opened} onClose={() => setLotsOf(null)} /> : null}
        </div>
    );
}
