import { useState, type DragEvent, type RefObject } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { X } from 'lucide-react';

import { fetchReportPins, reorderPins, unpinCatalogReport, unpinSavedReport } from '@/lib/api';
import { cn } from '@/lib/cn';
import { errorMessage } from '@/lib/errorMessage';
import { useMutation } from '@/lib/mutation';
import { ContextMenu, type ContextMenuAnchor, type ContextMenuItem } from '@/components/ui/ContextMenu';
import { IconButton } from '@/components/ui/IconButton';
import { InsertionLine } from '@/components/ui/InsertionLine';
import { RowActionsButton } from '@/components/ui/RowActionsButton';
import { useRowRemovalFocus } from '@/components/ui/rowRemovalFocus';
import { findCatalogReport } from '@/routes/ledgers/reports/catalog';
import type { PinnedReport, ReportSpec } from '@/types/report';

import { dropSide, movePin, neighbourOf, pinKey, withoutPin } from './pinnedReportOrder';

/**
 * Pinned reports in the rail, beneath the Reports destination (ADR-0104 D2).
 *
 * TWO LISTS, because the two kinds are not the same thing. A pinned CANNED
 * report sits directly under Reports — it is one of the reports, and reads as
 * a destination. A pinned SAVED report is a question someone wrote down, so
 * those group under "Saved": there can be many, and they belong to the reader
 * rather than to the app.
 *
 * WHY PINS AND NOT EVERY SAVED REPORT. Listing them all was the first proposal
 * and does not scale: the list is user-grown and unbounded, and this rail must
 * always have room for the account list below it. Pinning makes the rail's
 * length a decision rather than a consequence, so no cap has to exist.
 *
 * A CATALOG PIN CARRIES ONLY A KEY. Name and spec are resolved here, from the
 * same catalog the landing renders, so a preset's definition is never frozen
 * into a pin row — and a key this build no longer knows renders nothing, which
 * is the right end for a retired preset.
 *
 * THE ORDER IS THE READER'S (ADR-0104 D3). A pin is dragged to a new place in its
 * own list, or moved one place with Move up and Move down in its menu, the
 * keyboard's way; the Reports page's Saved list stays alphabetical. The rail
 * shows the new order at once. If the server refuses it (a pin was added or
 * removed elsewhere since the rail was read, `report-pins-order-stale`), the old
 * order goes back, a notice says the server's reason, and the pins are read
 * again. Unpin is in the same menu, so a pin can leave the rail
 * without a trip to the Reports page.
 *
 * THE MENU, ON A DENSE RAIL, IS ON THE SELECTED ROW (ADR-0021 Rule 10): the pin
 * whose report is open carries the kebab, every row reserves its slot, and a
 * right-click opens the same menu on any pin.
 *
 * THE DISCLOSURE IS ON THE REPORTS ROW, not here. A "Pinned" header of its
 * own was one label too many: the rail already says Reports, and a second word
 * underneath it to say "these are the pinned ones" spends a line explaining
 * what the indent shows. The caller owns the open state and renders this only
 * when expanded. "Saved" survives as a label because it separates two KINDS of
 * entry, which the indent cannot say.
 *
 * Renders nothing when there are no pins, so a ledger with none shows no
 * arrow at all rather than an empty disclosure. The caller remembers the open
 * state per browser, as it does the rest of the rail's state (ADR-0057).
 */
export function PinnedReportsGroup({
    ledgerId, pathname, homeRef,
}: {
    ledgerId: string;
    pathname: string;
    /**
     * Where focus goes when the last pin leaves the rail from its own menu: the
     * Reports destination, which stays when this list has nothing left to draw
     * (ADR-0023 §L).
     */
    homeRef: RefObject<HTMLElement | null>;
}) {
    const queryClient = useQueryClient();
    const pinsKey = ['report-pins', ledgerId];
    const pins = useQuery({
        queryKey: pinsKey,
        queryFn: () => fetchReportPins(ledgerId),
    });

    const all: readonly PinnedReport[] = pins.data ?? [];
    const { canned, saved } = railRows(all);
    const cannedKeys = canned.map((r) => r.key);
    const savedKeys = saved.map((r) => r.key);
    const drawnKeys = [...cannedKeys, ...savedKeys];
    const listOf = (key: string) => (cannedKeys.includes(key) ? cannedKeys : savedKeys);

    const [menu, setMenu] = useState<{ row: Row; anchor: ContextMenuAnchor } | null>(null);
    const [drag, setDrag] = useState<{ key: string; over: string | null } | null>(null);
    const [notice, setNotice] = useState<string | null>(null);

    // A pin that leaves the rail from its menu takes its link and kebab with it:
    // focus goes to the next pin's link, else the previous one's, else Reports.
    const rowControl = useRowRemovalFocus(drawnKeys, homeRef);

    const write = async (next: PinnedReport[]) => {
        await queryClient.cancelQueries({ queryKey: pinsKey });
        const previous = queryClient.getQueryData<PinnedReport[]>(pinsKey);
        queryClient.setQueryData<PinnedReport[]>(pinsKey, next);
        setNotice(null);
        return { previous };
    };
    const putBack = (context: { previous: PinnedReport[] | undefined } | undefined) => {
        if (context?.previous !== undefined) queryClient.setQueryData(pinsKey, context.previous);
    };
    const reread = () => queryClient.invalidateQueries({ queryKey: pinsKey });

    const reorder = useMutation({
        mutationFn: (args: { next: PinnedReport[]; label: string }) => reorderPins(ledgerId, args.next),
        onMutate: (args) => write(args.next),
        onError: (error, args, context) => {
            putBack(context);
            setNotice(`Could not move ${args.label}: ${errorMessage(error)}`);
        },
        onSettled: reread,
    });

    const unpin = useMutation({
        mutationFn: (args: { pin: PinnedReport; label: string }) => (args.pin.savedReportId !== null
            ? unpinSavedReport(ledgerId, args.pin.savedReportId)
            : unpinCatalogReport(ledgerId, args.pin.catalogKey!)),
        onMutate: (args) => write(withoutPin(all, pinKey(args.pin))),
        onError: (error, args, context) => {
            putBack(context);
            setNotice(`Could not unpin ${args.label}: ${errorMessage(error)}`);
        },
        // The Reports page's pin toggles read the same list, so they follow too.
        onSettled: reread,
    });

    // A moved row is the same element in its new place (keyed by its pin), so the
    // focus its ⋯ held stays with it: React gives focus back to an element it moved.
    const move = (row: Row, target: string) => {
        reorder.mutate({ next: movePin(all, row.key, target), label: row.label });
    };

    const menuItems = (row: Row): ContextMenuItem[] => {
        const up = neighbourOf(listOf(row.key), row.key, -1);
        const down = neighbourOf(listOf(row.key), row.key, 1);
        return [
            // At either end of its own list a move has nowhere to go; a catalog pin
            // and a saved one are never moved past each other.
            { id: 'up', label: 'Move up', disabled: up === null, onSelect: () => move(row, up!) },
            { id: 'down', label: 'Move down', disabled: down === null, onSelect: () => move(row, down!) },
            { id: 'unpin', label: 'Unpin', onSelect: () => unpin.mutate({ pin: row.pin, label: row.label }) },
        ];
    };

    // HTML5 drag and drop, as the account list does it: the row names itself in
    // dataTransfer and fades while it travels, a row of the same list accepts it on
    // dragover, and the state here drives the fade and the insertion line. A drop
    // takes the place of the row it lands on.
    const dragProps = (row: Row) => ({
        source: {
            draggable: true,
            onDragStart: (e: DragEvent<HTMLElement>) => {
                e.dataTransfer?.setData(PIN_DRAG_TYPE, row.key);
                if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
                setMenu(null);
                setDrag({ key: row.key, over: null });
            },
            onDragEnd: () => setDrag(null),
        },
        target: {
            onDragOver: (e: DragEvent<HTMLElement>) => {
                // Only within its own list, and not onto itself.
                if (drag === null || dropSide(listOf(row.key), drag.key, row.key) === null) return;
                e.preventDefault();
                if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
                if (drag.over !== row.key) setDrag({ ...drag, over: row.key });
            },
            onDragLeave: (e: DragEvent<HTMLElement>) => {
                // dragleave fires for every child crossed; only leaving the row ends its line.
                const next = e.relatedTarget as Node | null;
                if (next !== null && e.currentTarget.contains(next)) return;
                setDrag((d) => (d === null || d.over !== row.key ? d : { ...d, over: null }));
            },
            onDrop: (e: DragEvent<HTMLElement>) => {
                e.preventDefault();
                const dragged = drag === null ? undefined : [...canned, ...saved].find((r) => r.key === drag.key);
                setDrag(null);
                if (dragged !== undefined && dropSide(listOf(row.key), dragged.key, row.key) !== null) {
                    move(dragged, row.key);
                }
            },
        },
    });

    if (canned.length === 0 && saved.length === 0) return null;

    const renderRow = (row: Row, indent: 'pl-8' | 'pl-10') => {
        const active = isOpenReport(ledgerId, pathname, row);
        const { source, target } = dragProps(row);
        const side = drag !== null && drag.over === row.key ? dropSide(listOf(row.key), drag.key, row.key) : null;
        return (
            <li key={row.key} className="relative" {...target}>
                <RailLink
                    ledgerId={ledgerId}
                    row={row}
                    indent={indent}
                    active={active}
                    dragging={drag?.key === row.key}
                    linkRef={rowControl(row.key)}
                    sourceProps={source}
                    onContextMenu={(anchor) => setMenu({ row, anchor })}
                />
                {active ? (
                    <RowActionsButton
                        ref={rowControl(row.key, 'companion')}
                        size="sm"
                        label={`More actions for ${row.label}`}
                        onOpen={(anchor) => setMenu({ row, anchor })}
                        className="absolute inset-y-0 right-1 my-auto"
                    />
                ) : null}
                {side !== null ? (
                    <div className={cn('pointer-events-none absolute right-1', side === 'before' ? 'top-0' : 'bottom-0', indent === 'pl-8' ? 'left-8' : 'left-10')}>
                        <InsertionLine />
                    </div>
                ) : null}
            </li>
        );
    };

    return (
        <div className="space-y-px">
            {canned.length > 0 ? (
                <ul aria-label="Pinned reports">{canned.map((row) => renderRow(row, 'pl-8'))}</ul>
            ) : null}

            {/* "Saved" is a LABEL, not a second toggle. One disclosure, on the
                Reports row itself, is the whole of this control. */}
            {saved.length > 0 ? (
                <>
                    <p className="py-0.5 pr-2 pl-8 text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-subtle">
                        Saved
                    </p>
                    <ul aria-label="Pinned saved reports">{saved.map((row) => renderRow(row, 'pl-10'))}</ul>
                </>
            ) : null}

            {notice !== null ? (
                <div className="mx-2 mt-1 flex items-start gap-1">
                    <p role="alert" className="min-w-0 flex-1 text-[0.6875rem] text-state-danger">
                        {notice}
                    </p>
                    <IconButton size="sm" aria-label="Dismiss" onClick={() => setNotice(null)}>
                        <X aria-hidden className="size-icon-xs" />
                    </IconButton>
                </div>
            ) : null}

            {menu !== null ? (
                <ContextMenu
                    // A new anchor (another row, or the same one opened again) is a new menu.
                    key={`${menu.row.key}:${menu.anchor.x}:${menu.anchor.y}`}
                    anchor={menu.anchor}
                    items={menuItems(menu.row)}
                    label={`Actions for ${menu.row.label}`}
                    onClose={() => setMenu(null)}
                />
            ) : null}
        </div>
    );
}

/** What a dragged pin names itself by, so a drop elsewhere on the page ignores it. */
const PIN_DRAG_TYPE = 'application/x-coffer-report-pin';

/** One pin as the rail draws it. */
interface Row {
    key: string;
    pin: PinnedReport;
    label: string;
    spec: ReportSpec;
    /** Set for a saved report's pin. */
    savedId?: string;
}

/**
 * The two lists the rail draws from the reader's pins, each in the pins' order. A
 * catalog pin whose key this build does not know is dropped rather than rendered
 * as an entry that opens a retired report.
 */
function railRows(all: readonly PinnedReport[]): { canned: Row[]; saved: Row[] } {
    const canned = all.flatMap((pin) => {
        if (pin.catalogKey === null) return [];
        const entry = findCatalogReport(pin.catalogKey);
        return entry ? [{ key: pinKey(pin), pin, label: entry.name, spec: entry.spec }] : [];
    });
    const saved = all
        .filter((p) => p.savedReportId !== null && p.spec !== null)
        .map((pin) => ({ key: pinKey(pin), pin, label: pin.name ?? 'Report', spec: pin.spec!, savedId: pin.savedReportId! }));
    return { canned, saved };
}

/**
 * Whether this pin's report is the one open. The view keeps a saved report's
 * identity in `saved`, so the path alone cannot tell two pinned entries apart; a
 * canned report is told apart by its kind, since two catalog pins are both "no
 * saved id". No `kind` in the URL is the aggregation.
 */
function isOpenReport(ledgerId: string, pathname: string, row: Row): boolean {
    if (!pathname.startsWith(`/ledgers/${ledgerId}/reports/view`)) return false;
    const query = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search);
    const current = query?.get('saved') ?? null;
    const openKind = query?.get('kind') ?? null;
    return row.savedId === undefined
        ? current === null && openKind === (row.spec.kind ?? null)
        : current === row.savedId;
}

function RailLink({
    ledgerId, row, indent, active, dragging, linkRef, sourceProps, onContextMenu,
}: {
    ledgerId: string;
    row: Row;
    indent: 'pl-8' | 'pl-10';
    active: boolean;
    dragging: boolean;
    /** The row's control for useRowRemovalFocus: the link takes focus when a pin above or below goes. */
    linkRef: (el: HTMLElement | null) => void;
    sourceProps: {
        draggable: boolean;
        onDragStart: (e: DragEvent<HTMLElement>) => void;
        onDragEnd: () => void;
    };
    onContextMenu: (anchor: ContextMenuAnchor) => void;
}) {
    return (
        <Link
            ref={linkRef}
            to="/ledgers/$ledgerId/reports/view"
            params={{ ledgerId }}
            // The whole question goes into the URL, exactly as the landing
            // does it: a link carrying only an identity would open the default
            // report under a pinned name.
            search={row.savedId === undefined ? { ...row.spec } : { ...row.spec, saved: row.savedId, name: row.label }}
            title={row.label}
            {...sourceProps}
            onContextMenu={(e) => {
                e.preventDefault();
                onContextMenu({ x: e.clientX, y: e.clientY });
            }}
            className={cn(
                'flex items-center rounded py-0.5 pr-1 text-xs hover:bg-surface-hover',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                indent,
                active ? 'bg-accent-soft text-accent-soft-text' : 'text-text-muted',
                dragging && 'opacity-40',
            )}
        >
            <span className="min-w-0 flex-1 truncate">{row.label}</span>
            {/* The kebab's slot, on every row, so names end in one column
                whichever row carries it (ADR-0021 Rule 10). */}
            <span aria-hidden className="size-control-20px shrink-0" />
        </Link>
    );
}

/**
 * Whether this ledger has any pins the rail could show. Lets the Reports row
 * draw its disclosure arrow only when there is something behind it — an arrow
 * that opens nothing is worse than no arrow.
 *
 * The rail has no ledger yet on a page outside one until the ledger list
 * arrives, and none at all when there are no ledgers; it then asks nothing,
 * since a request without a ledger id is one the server can only refuse.
 */
export function useHasReportPins(ledgerId: string | undefined): boolean {
    const pins = useQuery({
        queryKey: ['report-pins', ledgerId],
        queryFn: () => fetchReportPins(ledgerId!),
        enabled: ledgerId !== undefined,
    });
    return (pins.data ?? []).length > 0;
}
