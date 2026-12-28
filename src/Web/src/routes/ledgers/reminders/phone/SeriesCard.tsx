import { cn } from '@/lib/cn';
import { usePendingButtonProps } from '@/components/ui/pending';
import type { ReminderSummary } from '@/lib/types';

import { seriesFigure, seriesName, seriesRuleLine } from './reminderPhoneFacts';

/**
 * One series on the List tab: the payee (strong) and the Paused chip, the rule line
 * (`<rule> · next <date> · Manual|Imported`) and, at the right, the muted amount, with "≈" for an
 * estimate. The unposted amount is not news, so it is never red or green (ADR-0023 §H).
 *
 * The card is one 44px-plus target. A tap opens the series' actions sheet (ADR-0134 C18), whose items hold
 * the desktop row's three buttons; a reader who cannot act on a series (`onOpen` null) gets the
 * same card as plain text. A change in flight (`pending`) keeps the card's focus and refuses the tap.
 */
export function SeriesCard({
    reminder,
    pending,
    onOpen,
}: {
    reminder: ReminderSummary;
    pending: boolean;
    onOpen: (() => void) | null;
}) {
    const pendingProps = usePendingButtonProps();
    const r = reminder;
    const figure = seriesFigure(r);
    const body = (
        <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 text-[0.9375rem] font-medium leading-[1.45]">
                    <span className="truncate">{seriesName(r)}</span>
                    {!r.isActive ? (
                        <span className="shrink-0 rounded border border-border bg-surface-muted px-1.5 py-0.5 text-[0.6875rem] uppercase leading-[1.3] tracking-wider text-text-muted">
                            Paused
                        </span>
                    ) : null}
                </p>
                <p className="mt-0.5 text-[0.8125rem] leading-[1.35] text-text-muted">{seriesRuleLine(r)}</p>
            </div>
            <span className="shrink-0 font-mono text-[0.9375rem] leading-[1.45] tabular-nums text-text-muted">
                {figure !== null
                    ? <>
                        {figure.estimate !== null
                            ? <span role="img" aria-label={figure.estimate}>≈</span>
                            : null}
                        {figure.text}
                    </>
                    : '—'}
            </span>
        </div>
    );
    return (
        <li className={cn('rounded border border-border bg-surface', r.isActive ? '' : 'opacity-70')}>
            {onOpen !== null ? (
                <button
                    type="button"
                    aria-label={`Actions for ${seriesName(r)}`}
                    aria-haspopup="dialog"
                    {...pendingProps(pending, onOpen)}
                    className="block min-h-fixed-64px w-full rounded px-3 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent aria-disabled:cursor-default"
                >
                    {body}
                </button>
            ) : (
                <div className="min-h-fixed-64px px-3 py-2.5">{body}</div>
            )}
        </li>
    );
}
