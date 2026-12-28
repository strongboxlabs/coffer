import { useRef, useState, type ReactNode } from 'react';

import { useEffectiveLedger } from '@/components/useEffectiveLedger';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import type { ContextMenuItem } from '@/components/ui/ContextMenu';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { MainArea } from '@/components/ui/SidebarLayout';
import { useRowRemovalFocus } from '@/components/ui/rowRemovalFocus';
import { cn } from '@/lib/cn';
import { errorMessage } from '@/lib/errorMessage';
import { useHideRail } from '@/lib/shellChrome';
import type { SavedReport } from '@/types/report';

import { ActionsSheet } from '../../phone/ActionsSheet';
import { GoToMenu } from '../../phone/GoToMenu';
import { PhoneTitleBar } from '../../register/investment/phone/PhoneControls';
import { PhoneListError, PhoneListLoading } from '../../structure/phone/PhoneStructureStates';
import { CATALOG } from '../catalog';
import { useReportsCatalog } from '../useReportsCatalog';
import { CatalogCard, SavedReportCard } from './ReportCard';
import { EditDetailsSheet } from './EditDetailsSheet';

/**
 * `/ledgers/:ledgerId/reports` on a phone (ADR-0135). It is the desktop page's other drawing over the
 * same hook (`useReportsCatalog`): the saved list's read, the names behind a card's subtitle, the
 * delete and its words are the desktop's, and none of them is copied here.
 *
 * What it draws: the rail is hidden and a Menu button opens the Go to sheet; the saved reports first
 * when there are any, then the Reports catalog, one card to a row. A saved report's owner has a 44px
 * kebab on its card that opens an actions sheet (Edit details..., Delete) in the desktop menu's words and
 * order; Edit details is a sheet, and Delete asks in a confirm sheet that stays open on a failure and says
 * it there, as the desktop's confirm does. A layout change holds still while any sheet is open (Modal
 * holds the layout) and Back closes only the top one.
 */
export function ReportsPhone() {
    useHideRail();
    // The rail is what remembers the last ledger on the desktop, and it is not drawn here: the
    // same hook writes the memory, so a reload of the tab comes back to this ledger.
    useEffectiveLedger();
    const {
        ledgerId, savedQuery, saved, specs, names, readerId, pendingDelete, askDelete, cancelDelete,
        confirmDelete, deleteBody, deleteError, deleting,
    } = useReportsCatalog();
    // A deleted report takes its card's kebab with it: focus goes to the next card's kebab, else the
    // previous card's, else the saved reports' own region, which stays when the last card goes.
    const savedRef = useRef<HTMLDivElement | null>(null);
    const actionsControl = useRowRemovalFocus(saved.map((r) => r.id), savedRef);

    // The report whose actions are open, and the one whose details are being edited.
    const [acting, setActing] = useState<SavedReport | null>(null);
    const [editing, setEditing] = useState<SavedReport | null>(null);

    const items: ContextMenuItem[] = acting === null ? [] : [
        { id: 'details', label: 'Edit details…', onSelect: () => setEditing(acting) },
        {
            id: 'delete',
            label: 'Delete',
            danger: true,
            // A failure from an earlier attempt belongs to that attempt: the confirm opens without it.
            onSelect: () => askDelete(acting),
        },
    ];

    return (
        <MainArea>
            <PhoneTitleBar
                ledgerId={ledgerId}
                ledgerName={null}
                accountName="Reports"
                leading={<GoToMenu />}
                onSelect={null}
                onMore={null}
            />
            <div className="relative min-h-0 flex-1">
                <div
                    role="region"
                    aria-label="Reports"
                    tabIndex={-1}
                    className="absolute inset-0 overflow-y-auto focus-visible:outline-none"
                >
                    <div className="pb-6">
                        <div
                            ref={savedRef}
                            role="group"
                            aria-label="Saved reports"
                            tabIndex={-1}
                            className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        >
                            {/* The empty copy only for a list that was read and is empty: while it is on
                                its way, or when it could not be read, "no saved reports" would say nothing
                                where the truth is that nobody has checked. */}
                            {savedQuery.isError ? (
                                <PhoneListError
                                    message={errorMessage(savedQuery.error, 'Could not load the saved reports.')}
                                    onRetry={() => void savedQuery.refetch()}
                                />
                            ) : savedQuery.isPending ? (
                                <PhoneListLoading noun="saved reports" />
                            ) : (
                                <div className="px-4 pt-4">
                                    {/* The intro is 14px, as the desktop's is (`ReportsPage`). */}
                                    <p className="mb-4 text-sm text-text-muted">
                                        {saved.length === 0
                                            ? 'Open a report, adjust it, and save it to keep it.'
                                            : `${saved.length} saved`}
                                    </p>
                                    {saved.length > 0 ? (
                                        <Section title="Saved">
                                            {saved.map((report, i) => (
                                                <SavedReportCard
                                                    key={report.id}
                                                    ledgerId={ledgerId}
                                                    report={report}
                                                    spec={specs[i]!}
                                                    names={names}
                                                    readerId={readerId}
                                                    onActions={() => setActing(report)}
                                                    actionsRef={actionsControl(report.id)}
                                                />
                                            ))}
                                        </Section>
                                    ) : null}
                                </div>
                            )}
                        </div>

                        <div className="px-4 pt-4">
                            <Section title="Reports">
                                {CATALOG.map((report) => (
                                    <CatalogCard key={report.key} ledgerId={ledgerId} report={report} />
                                ))}
                            </Section>
                        </div>
                    </div>
                </div>
            </div>

            {acting !== null ? (
                <ActionsSheet title={acting.name} items={items} onClose={() => setActing(null)} />
            ) : null}

            {editing !== null ? (
                <EditDetailsSheet ledgerId={ledgerId} report={editing} onClose={() => setEditing(null)} />
            ) : null}

            <ConfirmDialog
                placement="sheet"
                open={pendingDelete !== null}
                title="Delete this report?"
                body={
                    <>
                        {deleteBody}
                        {/* The confirm stays open on a failure (it closes only on success), so it is
                            where the failure is said. */}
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
        </MainArea>
    );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
    return (
        <section>
            <h2 className={cn('mb-2 font-semibold uppercase tracking-wider text-text-muted', PHONE_FIELD_TEXT.label)}>
                {title}
            </h2>
            <div className="grid gap-2">{children}</div>
        </section>
    );
}
