import { FIELD_LABEL_CLASS, useFieldText } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import type { SecurityComponent } from '@/lib/types';

import { DesktopOnlyNote } from '../../phone/DesktopOnlyNote';
import { optionLabel, sleevesTotal, sleevesTotalIsWhole, sleevesTotalText } from '../securityClassification';
import { SheetNote } from './securitySheetParts';

/** What the box says under the rows, which is also what the reader is sent to the desktop layout for. */
export const SLEEVES_DESKTOP_NOTE = 'Edit the sleeves on the desktop layout.';

/** A sleeve as one line: its asset class and region in the desktop's words, "(any region)" for none. */
const sleeveWords = (r: SecurityComponent): string =>
    `${optionLabel(r.assetClass)} \u00b7 ${r.region === null ? '(any region)' : optionLabel(r.region)}`;

/**
 * The look-through sleeves of a multi-asset security, drawn read-only (ADR-0135 D6): the desktop
 * editor's box with its caption, the total (13px mono; the warning colour is the state; a whole total is
 * default text, never green), the explanatory line and one row per sleeve, then the note that sleeves are edited
 * on the desktop layout. The phone's save sends the stored sleeves unchanged, so what is drawn here is
 * what a save writes. A failed read of the sleeves is told inside the box, where the rows would be.
 */
export function SleevesBox({ rows, readError }: {
    rows: readonly SecurityComponent[];
    /** Why the stored sleeves could not be read, while that is what holds Save back; null otherwise. */
    readError: string | null;
}) {
    const text = useFieldText();
    const total = sleevesTotal(rows);
    return (
        <div className="flex flex-col gap-2 rounded-md border border-border/60 bg-surface-muted/20 p-3">
            <div className="flex items-center justify-between gap-2">
                <span className={cn(FIELD_LABEL_CLASS, text.label)}>Look-through sleeves</span>
                <span className={cn('font-mono text-[0.8125rem] tabular-nums', sleevesTotalIsWhole(total) ? 'text-text' : 'text-state-warning')}>
                    {sleevesTotalText(total)}
                </span>
            </div>
            <SheetNote>Weights (should total 100%) used to decompose this multi-asset fund in allocation reports.</SheetNote>
            {rows.length > 0 ? (
                <ul className="flex flex-col">
                    {rows.map((r, i) => (
                        // Read-only rows are not targets, so they are not 44px: the 30px of a table row on a phone.
                        <li key={i} className="flex min-h-control-30px items-center justify-between gap-3 text-base text-text">
                            <span className="min-w-0">{sleeveWords(r)}</span>
                            <span className="flex-none font-mono tabular-nums">{r.weight.toFixed(1)}%</span>
                        </li>
                    ))}
                </ul>
            ) : readError === null ? <SheetNote>No sleeves yet.</SheetNote> : null}
            {readError !== null ? <SheetNote tone="danger">{readError}</SheetNote> : null}
            <DesktopOnlyNote sentence={SLEEVES_DESKTOP_NOTE} />
        </div>
    );
}
