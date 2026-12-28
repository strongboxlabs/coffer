import { useId, useRef } from 'react';

import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Panel, PanelBody, PanelHead } from '@/components/ui/Panel';
import { useRowRemovalFocus } from '@/components/ui/rowRemovalFocus';
import { LayoutNameDialog } from '@/components/imports/LayoutNameDialog';

import { layoutUpdatedOn, useImportLayouts } from './useImportLayouts';

/**
 * The saved delimited-file layouts, where they can be pruned.
 *
 * <b>Management lives here rather than in the import dialog</b> — deliberately, and by
 * the user's call. A layout you want to rename or delete is usually one you do NOT want
 * to import with, and cramming both into a dialog you can only reach by starting an
 * import means the only route to housekeeping runs through an action you did not want
 * to take. The import dialog keeps the three things that need a file in front of them:
 * reuse, override, and save-as-new.
 *
 * <b>"Layout" here, "mapping" in the code and the API.</b> It is the word the user
 * reaches for, and the API path shipped in 0.76.0 — renaming that would break MCP
 * clients for a vocabulary preference.
 *
 * The document is shown verbatim behind a disclosure instead of being summarised. A
 * summary would need a second reader — the browser does not parse YAML, and should not
 * start — and since the wizard writes its options out as comments, the document already
 * explains itself to anyone who opens it.
 *
 * The list, the rename and the delete are `useImportLayouts`'s, which the phone's Import layouts reads
 * too; this is the desktop drawing.
 */
export function ImportLayoutsPanel({ ledgerId }: { ledgerId: string }) {
    // A viewer reads the layouts and their documents, and renames or deletes none
    // (the API refuses a viewer both).
    const {
        canEdit, layouts, loading, loadError,
        renaming, setRenaming, rename, renamePending, renameError, closeRename, renameProblem,
        deleting, setDeleting, deletePending, deleteError, confirmDelete,
    } = useImportLayouts(ledgerId);
    // A deleted layout takes its row's Delete with it: focus goes to the next
    // row's Delete, else the previous row's, else the panel, since the list has
    // no add control (ADR-0023 §L).
    const panelRef = useRef<HTMLDivElement | null>(null);
    const headingId = useId();
    const deleteControl = useRowRemovalFocus(layouts.map((l) => l.id), panelRef);

    return (
        <Panel
            ref={panelRef}
            role="group"
            aria-labelledby={headingId}
            tabIndex={-1}
            className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
            <PanelHead>
                <span id={headingId} className="font-medium">Import layouts</span>
            </PanelHead>
            <PanelBody>
                <p className="mb-3 text-xs text-text-muted">
                    How a delimited file from one institution is read — which column is the
                    date, which is the amount, and so on. Saved when you import, and offered
                    again next time. Shared across every account in this ledger, because two
                    cards from the same issuer export the same shape.
                </p>

                {loading ? (
                    <p className="text-sm text-text-muted">Loading…</p>
                ) : loadError !== null ? (
                    <p role="alert" className="text-sm text-state-danger">
                        {loadError}
                    </p>
                ) : layouts.length === 0 ? (
                    <p className="text-sm text-text-muted">
                        {canEdit
                            ? 'None saved yet. Import a CSV and choose “Save as…” to keep the layout you describe.'
                            : 'None saved yet.'}
                    </p>
                ) : (
                    <ul className="divide-y divide-border">
                        {layouts.map((layout) => (
                            <li key={layout.id} className="py-2">
                                <div className="flex items-center justify-between gap-3">
                                    <span className="min-w-0">
                                        <span className="block truncate text-sm text-text">
                                            {layout.name}
                                        </span>
                                        <span className="block text-[0.6875rem] text-text-subtle">
                                            Updated {layoutUpdatedOn(layout)}
                                        </span>
                                    </span>
                                    {/* Plain buttons, not a right-click menu. This list is
                                        short and the actions are the whole point of the
                                        panel; an affordance nobody knows to look for is one
                                        nobody uses. */}
                                    {canEdit ? (
                                        <span className="flex shrink-0 gap-1">
                                            <Button
                                                type="button"
                                                variant="ghost"
                                                size="sm"
                                                onClick={() => setRenaming(layout)}
                                            >
                                                Rename
                                            </Button>
                                            <Button
                                                ref={deleteControl(layout.id)}
                                                type="button"
                                                variant="ghost"
                                                size="sm"
                                                onClick={() => setDeleting(layout)}
                                            >
                                                Delete
                                            </Button>
                                        </span>
                                    ) : null}
                                </div>
                                <details className="mt-1">
                                    <summary className="cursor-pointer text-[0.6875rem] text-text-subtle">
                                        Show document
                                    </summary>
                                    <pre className="mt-1 overflow-x-auto rounded border border-border bg-surface p-2 font-mono text-[0.6875rem] text-text-muted">
                                        {layout.definitionYaml}
                                    </pre>
                                </details>
                            </li>
                        ))}
                    </ul>
                )}
            </PanelBody>

            {renaming !== null ? (
                <LayoutNameDialog
                    title="Rename layout"
                    label="Name"
                    initialName={renaming.name}
                    submitLabel="Rename"
                    pending={renamePending}
                    error={renameError}
                    // Its OWN name is allowed here (renameProblem).
                    validateName={renameProblem}
                    onSubmit={rename}
                    onClose={closeRename}
                />
            ) : null}

            {deleting !== null ? (
                <ConfirmDialog
                    open
                    variant="danger"
                    title={`Delete “${deleting.name}”?`}
                    confirmLabel="Delete"
                    isConfirming={deletePending}
                    body={
                        <>
                            {/* Worth saying plainly: nothing references a layout once an
                                import has run, so this cannot reach the transactions it
                                produced. Someone who is not sure will otherwise keep dead
                                layouts forever rather than risk their register. */}
                            This removes the saved layout only. Transactions already imported
                            with it are unaffected — you just won’t be offered it next time.
                            {deleteError !== null ? (
                                <p className="mt-2 text-state-danger">
                                    {deleteError}
                                </p>
                            ) : null}
                        </>
                    }
                    onConfirm={confirmDelete}
                    onCancel={() => setDeleting(null)}
                />
            ) : null}
        </Panel>
    );
}
