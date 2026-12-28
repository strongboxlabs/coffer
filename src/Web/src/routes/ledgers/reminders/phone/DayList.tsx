import type { ReactNode } from 'react';

import { cn } from '@/lib/cn';
import { usePendingButtonProps } from '@/components/ui/pending';
import type { UpcomingOccurrence } from '@/lib/types';

import { dayHeading, glyphOf, occurrenceFigure } from './reminderPhoneFacts';

/**
 * The selected day's occurrences as full-width rows under the month grid: the glyph, the payee,
 * the amount and the glyph's action, at least 56px tall. The action is the desktop chip's:
 *
 * - ● due: for an owner or editor a button, "Post or skip…", that opens the occurrence sheet;
 * - ⊘ skipped: for an owner or editor a button, "Restore", that restores that one occurrence;
 * - ✓ posted: plain text, "Posted" (undoing a post is deleting a real transaction, which belongs
 *   in the register);
 * - for a viewer every row reads: "Due" and "Skipped", and nothing opens or restores.
 *
 * A series with no single source account has no currency, so its row carries no figure.
 */
export function DayList({
    date,
    todayDate,
    items,
    canEdit,
    unskipping,
    emptyLine,
    onOpen,
    onUnskip,
}: {
    date: string;
    todayDate: string;
    items: readonly UpcomingOccurrence[];
    canEdit: boolean;
    unskipping: boolean;
    /** What an empty day says. */
    emptyLine: string;
    onOpen: (o: UpcomingOccurrence) => void;
    onUnskip: (o: UpcomingOccurrence) => void;
}) {
    const heading = dayHeading(date, todayDate);
    return (
        <section aria-label={`Reminders on ${heading.date}`} className="space-y-2">
            <h3 className="text-[0.9375rem] font-semibold">
                <span className={heading.today ? 'text-accent' : ''}>{heading.lead}</span> · {heading.date}
            </h3>
            {items.length === 0 ? (
                <p className="text-[0.8125rem] text-text-muted">{emptyLine}</p>
            ) : (
                <ul className="space-y-2">
                    {items.map((o) => (
                        <OccurrenceRow
                            // An occurrence is its series on its date, and a posted one is its own row.
                            key={`${o.reminderId}:${o.date}:${o.kind === 'scheduled' ? 'posted' : 'due'}`}
                            occ={o}
                            canEdit={canEdit}
                            unskipping={unskipping}
                            onOpen={onOpen}
                            onUnskip={onUnskip}
                        />
                    ))}
                </ul>
            )}
        </section>
    );
}

function OccurrenceRow({ occ, canEdit, unskipping, onOpen, onUnskip }: {
    occ: UpcomingOccurrence;
    canEdit: boolean;
    unskipping: boolean;
    onOpen: (o: UpcomingOccurrence) => void;
    onUnskip: (o: UpcomingOccurrence) => void;
}) {
    const pendingProps = usePendingButtonProps();
    const figure = occurrenceFigure(occ);
    const due = occ.kind === 'reminder';
    const skipped = occ.kind === 'skipped';

    const rowClass = cn(
        'flex min-h-fixed-56px w-full items-center gap-2 rounded border px-3 text-left text-[0.9375rem]',
        due ? 'border-accent/30 bg-accent-soft text-accent' : 'border-border bg-surface',
        occ.kind === 'scheduled' ? 'text-text-muted' : '',
        skipped ? 'text-text-subtle' : '',
    );
    const content = (action: ReactNode) => (
        <>
            <span aria-hidden className="w-icon-lg flex-none text-center">{glyphOf(occ)}</span>
            <span className={cn('min-w-0 flex-1 truncate font-medium', skipped ? 'line-through' : '')}>
                {occ.payee ?? 'Reminder'}
            </span>
            {figure !== null ? (
                <span className="flex-none font-mono text-sm tabular-nums">
                    {figure.estimate !== null ? <span role="img" aria-label={figure.estimate}>≈</span> : null}
                    {figure.text}
                </span>
            ) : null}
            {action}
        </>
    );

    // A due occurrence of an owner or editor opens the occurrence sheet.
    if (due && canEdit) {
        return (
            <li>
                <button
                    type="button"
                    aria-haspopup="dialog"
                    onClick={() => onOpen(occ)}
                    className={cn(rowClass, 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent')}
                >
                    {content(<span className="flex-none font-medium">Post or skip…</span>)}
                </button>
            </li>
        );
    }
    // A skipped occurrence of an owner or editor is restored by a press: three fire errors tell
    // a person to un-skip.
    if (skipped && canEdit) {
        return (
            <li>
                <button
                    type="button"
                    {...pendingProps(unskipping, () => onUnskip(occ))}
                    className={cn(rowClass, 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent aria-disabled:cursor-default aria-disabled:opacity-50')}
                >
                    {content(<span className="flex-none font-medium text-accent">Restore</span>)}
                </button>
            </li>
        );
    }
    return (
        <li>
            <div className={rowClass}>
                {content(
                    <span className="flex-none text-text-subtle">
                        {due ? 'Due' : skipped ? 'Skipped' : 'Posted'}
                    </span>,
                )}
            </div>
        </li>
    );
}
