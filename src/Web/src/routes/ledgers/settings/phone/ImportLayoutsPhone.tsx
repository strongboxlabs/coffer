import { useRef, useState } from 'react';
import { useParams } from '@tanstack/react-router';

import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { Panel, PanelBody, PanelHead } from '@/components/ui/Panel';
import { useRowRemovalFocus } from '@/components/ui/rowRemovalFocus';
import { LayoutNameDialog } from '@/components/imports/LayoutNameDialog';
import { cn } from '@/lib/cn';
import type { CsvMapping } from '@/lib/types';

import { KebabGlyph } from '../../../system/phone/UserParts';
import { ActionsSheet } from '../../phone/ActionsSheet';
import { CodeBlock } from '../../phone/CodeBlock';
import { PhoneFieldScope } from '../../phone/PhoneFieldScope';
import { PhoneSheet } from '../../register/investment/phone/PhoneSheet';
import { layoutUpdatedOn, useImportLayouts } from '../useImportLayouts';

const NOTE = PHONE_FIELD_TEXT.note;

/**
 * Settings, Import layouts on a phone (ADR-0135 D1): the desktop panel's other drawing over
 * `useImportLayouts`. The saved delimited-file layouts, where they can be pruned: each is a row with its
 * name and when it was updated, and a tap opens an actions sheet with what the reader may do. Show
 * document (anyone: the YAML in a tall sheet, verbatim, in a `CodeBlock`), Rename and Delete (an editor
 * or owner; a viewer's sheet holds Show document alone).
 *
 * Rename is the shared name dialog drawn as a sheet, with the layout's own name allowed (the rule is the
 * hook's), and it sends the stored document back unchanged. Delete asks in a confirm sheet, in the
 * desktop's words. There is no add control, as on the desktop: a layout is saved from an import.
 */
export function ImportLayoutsPhone() {
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const {
        canEdit, layouts, loading, loadError,
        renaming, setRenaming, rename, renamePending, renameError, closeRename, renameProblem,
        deleting, setDeleting, deletePending, deleteError, confirmDelete,
    } = useImportLayouts(ledgerId);

    const [acting, setActing] = useState<CsvMapping | null>(null);
    const [showing, setShowing] = useState<CsvMapping | null>(null);
    // A deleted layout takes its row with it: focus goes to the next row, the previous one, or the panel,
    // since the list has no add control (ADR-0023 §L).
    const panelRef = useRef<HTMLDivElement | null>(null);
    const rowOf = useRowRemovalFocus(layouts.map((l) => l.id), panelRef);

    return (
        <PhoneFieldScope>
            <Panel
                ref={panelRef}
                role="group"
                aria-label="Import layouts"
                tabIndex={-1}
                className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
                <PanelHead>
                    <span className="font-medium">Import layouts</span>
                </PanelHead>
                <PanelBody className="space-y-3">
                    <p className={cn('text-text-muted', NOTE)}>
                        How a delimited file from one institution is read — which column is the
                        date, which is the amount, and so on. Saved when you import, and offered
                        again next time. Shared across every account in this ledger, because two
                        cards from the same issuer export the same shape.
                    </p>

                    {loading ? (
                        <p className="text-sm text-text-muted">Loading…</p>
                    ) : loadError !== null ? (
                        <p role="alert" className="text-sm text-state-danger">{loadError}</p>
                    ) : layouts.length === 0 ? (
                        <p className="text-sm text-text-muted">
                            {canEdit
                                ? 'None saved yet. Import a CSV and choose “Save as…” to keep the layout you describe.'
                                : 'None saved yet.'}
                        </p>
                    ) : (
                        <ul className="divide-y divide-border">
                            {layouts.map((layout) => (
                                <li key={layout.id}>
                                    <button
                                        ref={rowOf(layout.id)}
                                        type="button"
                                        aria-haspopup="dialog"
                                        onClick={() => setActing(layout)}
                                        className="flex min-h-control-44px w-full items-center justify-between gap-3 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
                                    >
                                        <span className="min-w-0 flex-1">
                                            <span className="block break-words text-base text-text">{layout.name}</span>
                                            <span className={cn('block text-text-subtle', NOTE)}>
                                                Updated {layoutUpdatedOn(layout)}
                                            </span>
                                        </span>
                                        <KebabGlyph />
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                </PanelBody>
            </Panel>

            {acting !== null ? (
                <ActionsSheet
                    title={acting.name}
                    items={[
                        { id: 'show', label: 'Show document', onSelect: () => setShowing(acting) },
                        ...(canEdit
                            ? [
                                { id: 'rename', label: 'Rename', onSelect: () => setRenaming(acting) },
                                { id: 'delete', label: 'Delete', danger: true, onSelect: () => setDeleting(acting) },
                            ]
                            : []),
                    ]}
                    onClose={() => setActing(null)}
                />
            ) : null}

            {showing !== null ? (
                <PhoneSheet title={showing.name} tall onClose={() => setShowing(null)}>
                    <div className="p-4">
                        <CodeBlock label={`${showing.name} document`}>{showing.definitionYaml}</CodeBlock>
                    </div>
                </PhoneSheet>
            ) : null}

            {renaming !== null ? (
                <LayoutNameDialog
                    placement="sheet"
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

            <ConfirmDialog
                open={deleting !== null}
                placement="sheet"
                variant="danger"
                title={`Delete “${deleting?.name ?? ''}”?`}
                confirmLabel="Delete"
                isConfirming={deletePending}
                body={(
                    <>
                        {/* Worth saying plainly: nothing references a layout once an import has run, so this
                            cannot reach the transactions it produced. */}
                        This removes the saved layout only. Transactions already imported
                        with it are unaffected — you just won’t be offered it next time.
                        {deleteError !== null ? (
                            <span className="mt-2 block text-state-danger">{deleteError}</span>
                        ) : null}
                    </>
                )}
                onConfirm={confirmDelete}
                onCancel={() => setDeleting(null)}
            />
        </PhoneFieldScope>
    );
}
