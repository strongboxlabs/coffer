import { Link } from '@tanstack/react-router';

import { CAPTION_CASE_CLASS, PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import type { ReportSpec, SavedReport } from '@/types/report';

import type { CatalogReport } from '../catalog';
import { describeSpec } from '../describeSpec';
import { ReportPinToggle } from '../PinToggle';
import type { SpecNames } from '../reportFilters';

/**
 * The link that opens a report: the whole card. Its name sits in a 44px row that the controls overlay at
 * the card's top right, and what the card says under the name runs the card's full width below that row.
 */
const OPEN_LINK = cn(
    'flex min-w-0 flex-col gap-0.5 rounded pb-3 pl-3 pr-3 text-left',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent',
);

/** What a card says under its name: the blurb, the subtitle, the Shared caption, at the phone's 13px. */
const SECONDARY = cn('text-text-muted', PHONE_FIELD_TEXT.note, 'leading-[1.125rem]');

/**
 * The card's name row: as tall as the controls beside it, the name at 15px, cut short of the controls that
 * overlay the row's right end (one 44px pin, or the pin and a kebab).
 */
function NameRow({ name, reserve }: { name: string; reserve: 'pin' | 'pin-and-kebab' }) {
    return (
        <span className="flex min-h-control-44px min-w-0 items-center">
            <span className="min-w-0 truncate text-[0.9375rem] font-semibold text-text">{name}</span>
            {/* The room the overlaid controls take, each a 44px target. */}
            <span aria-hidden className="w-control-44px shrink-0" />
            {reserve === 'pin-and-kebab' ? <span aria-hidden className="w-control-44px shrink-0" /> : null}
        </span>
    );
}

/** Where a card's controls sit: over the right end of its name row, outside the link. */
const CONTROLS = 'absolute right-0 top-0 flex items-center';

/**
 * A canned report's card in the Reports catalog on a phone (ADR-0135): its name at 15px, its blurb at 13px
 * across the card's width under the name, and a 44px pin toggle at the name row's end. The card opens the
 * report as the catalog's preset, with no `name` (the view names itself; a preset name carried in the URL
 * went stale the moment a control moved). The pin is a sibling of the link, never inside it, as on the
 * desktop: a button in an anchor is invalid and its press would follow the link.
 */
export function CatalogCard({ ledgerId, report }: { ledgerId: string; report: CatalogReport }) {
    return (
        <div className="relative rounded border border-border bg-surface">
            <Link to="/ledgers/$ledgerId/reports/view" params={{ ledgerId }} search={{ ...report.spec }} className={cn(OPEN_LINK, 'gap-0')}>
                <NameRow name={report.name} reserve="pin" />
                {/* The catalog's blurb is set on a 24px line, straight under the name row (no gap); the saved cards' lines are snug. */}
                <span className={cn(SECONDARY, 'leading-6')}>{report.blurb}</span>
            </Link>
            <span className={CONTROLS}>
                <ReportPinToggle ledgerId={ledgerId} target={{ kind: 'catalog', key: report.key }} name={report.name} touch />
            </span>
        </div>
    );
}

/**
 * A saved report's card (ADR-0135), with the desktop's cues: its name, the owner's description whole,
 * the subtitle in the words the report's own header uses (each kind by its own describer), and "Shared"
 * (or "Shared by <owner>" for someone else's) when other people can see it. Beside them the 44px pin
 * toggle and, for the report's owner alone, a 44px kebab that asks the page for the report's actions:
 * only an owner may change or delete a report, so no one else is offered a press that would fail.
 */
export function SavedReportCard({
    ledgerId, report, spec, names, readerId, onActions, actionsRef,
}: {
    ledgerId: string;
    report: SavedReport;
    /** The report's spec as its own report reads it (kindSpecFromSearch). */
    spec: ReportSpec;
    /** What names the report's filters, as far as it has been read. */
    names: SpecNames;
    /** The reader, once known. */
    readerId: string | undefined;
    /** Opens the report's actions sheet. Offered to the report's owner only. */
    onActions: () => void;
    /** Given the kebab, whose Delete takes the card away (useRowRemovalFocus). */
    actionsRef: (el: HTMLElement | null) => void;
}) {
    const mine = readerId !== undefined && report.ownerUserId === readerId;
    return (
        // Every saved card carries the accent-soft border, as the desktop's does (`ReportsPage`'s `SavedCard`).
        <div className="relative rounded border border-accent-soft bg-surface">
            <Link
                to="/ledgers/$ledgerId/reports/view"
                params={{ ledgerId }}
                search={{ ...report.spec, saved: report.id, name: report.name }}
                className={OPEN_LINK}
            >
                <NameRow name={report.name} reserve={mine ? 'pin-and-kebab' : 'pin'} />
                {report.description ? <span className={cn(SECONDARY, 'text-text')}>{report.description}</span> : null}
                <span className={SECONDARY}>{describeSpec(spec, names)}</span>
                {report.visibility === 'ledger' ? (
                    <span className={cn('text-[0.6875rem] font-semibold leading-[1.3] text-accent-soft-text', CAPTION_CASE_CLASS)}>
                        {readerId !== undefined && !mine ? `Shared by ${report.ownerName}` : 'Shared'}
                    </span>
                ) : null}
            </Link>
            <span className={CONTROLS}>
                <ReportPinToggle ledgerId={ledgerId} target={{ kind: 'saved', id: report.id }} name={report.name} touch />
                {mine ? (
                    // The desktop's row kebab, glyph and all (`RowActionsButton`), in a 44px target.
                    <button
                        ref={actionsRef}
                        type="button"
                        aria-label={`More actions for ${report.name}`}
                        aria-haspopup="dialog"
                        onClick={onActions}
                        className="inline-flex size-control-44px shrink-0 items-center justify-center rounded text-text-muted hover:bg-surface-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                        <svg width={14} height={14} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                            <circle cx="8" cy="3" r="1.4" />
                            <circle cx="8" cy="8" r="1.4" />
                            <circle cx="8" cy="13" r="1.4" />
                        </svg>
                    </button>
                ) : null}
            </span>
        </div>
    );
}
