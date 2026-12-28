import { useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';

import { errorMessage } from '@/lib/errorMessage';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ContextMenu, type ContextMenuAnchor } from '@/components/ui/ContextMenu';
import { RowActionsButton } from '@/components/ui/RowActionsButton';
import { useRowRemovalFocus } from '@/components/ui/rowRemovalFocus';
import { Breadcrumb } from '@/components/ui/Breadcrumb';
import { MainArea, MainPane, TopBar } from '@/components/ui/SidebarLayout';
import type { ReportSpec, SavedReport } from '@/types/report';

import { ListError, ListLoading } from '../structure/StructureStates';
import { CATALOG } from './catalog';
import { describeSpec } from './describeSpec';
import { EditDetailsDialog } from './EditDetailsDialog';
import { ReportPinToggle } from './PinToggle';
import type { SpecNames } from './reportFilters';
import { useReportsCatalog } from './useReportsCatalog';

/**
 * `/ledgers/:ledgerId/reports` — the Reports destination (ADR-0104 D1).
 *
 * SAVED FIRST, catalog below. The catalog is a thing you read twice to learn
 * what exists; a memorized report is one you come back to every month, and
 * putting the two in one undifferentiated list makes the frequent case pay for
 * the rare one.
 *
 * The rejected alternative was listing every saved report in the RAIL, the way
 * accounts are listed. The reasoning held — a named, returned-to report is the
 * same kind of object as an account — but the mechanism does not scale: the
 * list is user-grown and unbounded, and the rail must always show accounts.
 * ADR-0104 D2 keeps the benefit by making pinning an explicit act instead.
 */
export function ReportsPage() {
    const {
        ledgerId, ledger, savedQuery, saved, specs, names, readerId, pendingDelete, askDelete, cancelDelete,
        confirmDelete, deleteBody, deleteError, deleting,
    } = useReportsCatalog();
    // A deleted report takes its card's ⋯ with it: focus goes to the next card's
    // ⋯, else the previous card's, else the saved reports' own region, which
    // stays on the page when the last card goes: the list has no add control
    // (ADR-0023 §L).
    const savedRef = useRef<HTMLDivElement | null>(null);
    const actionsControl = useRowRemovalFocus(saved.map((r) => r.id), savedRef);

    // A card's ⋯ menu, and the report whose details are being edited.
    const [menu, setMenu] = useState<{ report: SavedReport; anchor: ContextMenuAnchor } | null>(null);
    const [editing, setEditing] = useState<SavedReport | null>(null);

    return (
        <MainArea>
            <TopBar>
                <Breadcrumb
                    items={[
                        {
                            label: ledger?.name ?? 'Ledger',
                            node: (
                                <Link to="/ledgers/$ledgerId" params={{ ledgerId }} className="hover:underline">
                                    {ledger?.name ?? 'Ledger'}
                                </Link>
                            ),
                        },
                        { label: 'Reports' },
                    ]}
                />
            </TopBar>
            <MainPane>
                <div className="mx-auto max-w-5xl space-y-4 p-5">
                <h1 className="text-xl font-semibold tracking-tight">Reports</h1>
                <div
                    ref={savedRef}
                    role="group"
                    aria-label="Saved reports"
                    tabIndex={-1}
                    className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                {/* The empty copy only for a list that was read and is empty:
                    while it is on its way, or when it could not be read, "no
                    saved reports" would say nothing where the truth is that
                    nobody has checked. */}
                {savedQuery.isError ? (
                    <ListError
                        message={errorMessage(savedQuery.error, 'Could not load the saved reports.')}
                        onRetry={() => void savedQuery.refetch()}
                    />
                ) : savedQuery.isPending ? (
                    <ListLoading noun="saved reports" />
                ) : (
                    <>
                        <p className="mb-4 text-sm text-text-muted">
                            {saved.length === 0
                                ? 'Open a report, adjust it, and save it to keep it.'
                                : `${saved.length} saved`}
                        </p>

                        {saved.length > 0 ? (
                            // Alphabetical, as the server lists them: the order the
                            // reader keeps is the rail's (ADR-0104 D3).
                            <Section title="Saved">
                                {saved.map((report, i) => (
                                    <SavedCard
                                        key={report.id}
                                        ledgerId={ledgerId}
                                        report={report}
                                        spec={specs[i]!}
                                        names={names}
                                        readerId={readerId}
                                        onActions={(anchor) => setMenu({ report, anchor })}
                                        actionsRef={actionsControl(report.id)}
                                    />
                                ))}
                            </Section>
                        ) : null}
                    </>
                )}
                </div>

                {menu !== null ? (
                    <ContextMenu
                        anchor={menu.anchor}
                        label={`Actions for ${menu.report.name}`}
                        items={[
                            { id: 'details', label: 'Edit details…', onSelect: () => setEditing(menu.report) },
                            {
                                id: 'delete',
                                label: 'Delete',
                                danger: true,
                                onSelect: () => {
                                    // A failure from an earlier attempt belongs to
                                    // that attempt: the confirm opens without it.
                                    askDelete(menu.report);
                                },
                            },
                        ]}
                        onClose={() => setMenu(null)}
                    />
                ) : null}

                {editing !== null ? (
                    <EditDetailsDialog ledgerId={ledgerId} report={editing} onClose={() => setEditing(null)} />
                ) : null}

                <ConfirmDialog
                    open={pendingDelete !== null}
                    title="Delete this report?"
                    body={
                        <>
                            {deleteBody}
                            {/* The confirm stays open on a failure (it closes only
                                on success), so it is where the failure is said. */}
                            {deleteError !== null ? (
                                <p role="alert" className="mt-2 text-state-danger">
                                    {deleteError}
                                </p>
                            ) : null}
                        </>
                    }
                    confirmLabel="Delete"
                    variant="danger"
                    isConfirming={deleting}
                    onConfirm={confirmDelete}
                    onCancel={cancelDelete}
                />

                <Section title="Reports">
                    {CATALOG.map((report) => (
                        <div key={report.key} className="relative">
                        <Link
                            to="/ledgers/$ledgerId/reports/view"
                            params={{ ledgerId }}
                            // No `name`: the view names itself. A preset name
                            // carried in the URL went stale the moment the
                            // reader changed a control, so the heading kept
                            // claiming a report they had already left.
                            search={{ ...report.spec }}
                            className="flex h-full min-w-0 flex-col gap-0.5 rounded border border-border bg-surface px-2.5 py-2 hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        >
                            {/* Clear of the pin, which sits over the card's corner. */}
                            <span className="truncate pr-6 text-xs font-semibold text-text">{report.name}</span>
                            <span className="text-[0.6875rem] text-text-subtle">{report.blurb}</span>
                        </Link>
                        {/* Outside the Link: a button nested in an anchor is
                            invalid, and clicking it would follow the link. */}
                        <span className="absolute top-1 right-1">
                            <ReportPinToggle
                                ledgerId={ledgerId}
                                target={{ kind: 'catalog', key: report.key }}
                                name={report.name}
                            />
                        </span>
                        </div>
                    ))}
                </Section>
                </div>
            </MainPane>
        </MainArea>
    );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
    return (
        <section className="mb-5">
            <h2 className="mb-1.5 text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">
                {title}
            </h2>
            <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">{children}</div>
        </section>
    );
}

function SavedCard({
    ledgerId, report, spec, names, readerId, onActions, actionsRef,
}: {
    ledgerId: string;
    report: SavedReport;
    /** The report's spec as its own report reads it (kindSpecFromSearch). */
    spec: ReportSpec;
    /** What names the report's filters, as far as it has been read. */
    names: SpecNames;
    /** The reader, once known: only a report's owner may change or delete it. */
    readerId: string | undefined;
    /** Opens the card's ⋯ menu (Edit details…, Delete) at the button. */
    onActions: (anchor: ContextMenuAnchor) => void;
    /** Given the card's ⋯, whose Delete takes the card away (useRowRemovalFocus). */
    actionsRef: (el: HTMLElement | null) => void;
}) {
    const mine = readerId !== undefined && report.ownerUserId === readerId;
    // In the words the report's own subtitle uses, so a saved report reads the
    // same on its card as when it is open: each kind by its own describer, a
    // preset as-of with the day it means today.
    const subtitle = describeSpec(spec, names);
    return (
        <div className="relative">
        <Link
            to="/ledgers/$ledgerId/reports/view"
            params={{ ledgerId }}
            search={{ ...report.spec, saved: report.id, name: report.name }}
            className="flex h-full min-w-0 flex-col gap-0.5 rounded border border-accent-soft bg-surface px-2.5 py-2 hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
            {/* Clear of the pin and the ⋯, which sit over the card's corner. */}
            <span className={`truncate text-xs font-semibold text-text ${mine ? 'pr-12' : 'pr-6'}`}>{report.name}</span>
            {/* The owner's words on what it is for, whole. */}
            {report.description ? <span className="text-xs text-text">{report.description}</span> : null}
            {/* Whole, not cut: the description is what tells two saved reports
                apart, and its most specific part (the range) comes last. */}
            <span className="text-[0.6875rem] text-text-subtle">{subtitle}</span>
            {/* Whether other people can see it, and whose it is when it is not
                the reader's, is the only state worth showing before the report
                is opened — everything else is in the report. Someone else's
                report is one shared with the ledger, or the reader could not
                see it. */}
            {report.visibility === 'ledger' ? (
                <span className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-accent-soft-text">
                    {readerId !== undefined && !mine ? `Shared by ${report.ownerName}` : 'Shared'}
                </span>
            ) : null}
        </Link>
        {/* Outside the Link, not inside it: a button nested in an anchor is
            invalid, and clicking it would also follow the link. Someone else's
            report shows only its pin. */}
        <span className="absolute top-1 right-1 flex items-center">
            <ReportPinToggle
                ledgerId={ledgerId}
                target={{ kind: 'saved', id: report.id }}
                name={report.name}
            />
            {mine ? (
                <RowActionsButton ref={actionsRef} label={`More actions for ${report.name}`} onOpen={onActions} />
            ) : null}
        </span>
        </div>
    );
}
