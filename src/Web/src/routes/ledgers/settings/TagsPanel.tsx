import { useMemo, useRef } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';

import type { TagDto } from '@/lib/types';
import { errorMessage } from '@/lib/errorMessage';
import { cn } from '@/lib/cn';
import { useLedgerRole } from '@/lib/useLedgerRole';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ContextMenu } from '@/components/ui/ContextMenu';
import { Panel } from '@/components/ui/Panel';
import { useFocusHandOff, useRowRemovalFocus } from '@/components/ui/rowRemovalFocus';

import { rowLinkClass, transactionCountLabel } from '../structure/rowStyles';
import { StructureRow } from '../structure/StructureRow';
import { ActionError, ListEmpty, ListError, ListLoading, ListNoMatches } from '../structure/StructureStates';
import { StructureToolbar } from '../structure/StructureToolbar';
import { useRowMenu } from '../structure/useRowMenu';
import { MergeTagDialog, TagCreateDialog, TagEditDialog } from './TagDialogs';
import { TagDeleteBody } from './TagDeleteBody';
import { mergeSummaryText } from './mergeSummary';
import { tagRowMenu } from './tagRowMenu';
import { useTagDialogs } from './useTagDialogs';
import { useTagsList } from './useTagsList';

/**
 * The Tags tab of Structure (Tags v1, ADR-0111). The per-ledger tag dictionary that's
 * otherwise only reachable inline in the transaction editor + register
 * filter: every tag with its colour + how many transactions carry it, and create / rename
 * / recolour / merge / delete (delete-in-use allowed, confirmed) / remove-unused. A tag's
 * name opens the list of its transactions.
 * Reads + writes the dedicated /tags endpoints (the ledger tag list is
 * the shared ['tags', ledgerId] query the editor, filter, and register
 * chip colours also use, so a change here repaints all of them). It uses the toolbar, row,
 * menu and states the other two tabs use.
 *
 * What the list reads is `useTagsList`, and what the flows write is `useTagDialogs` and the form
 * hooks beside it, which the phone's sheets read too; this file is the desktop's drawing.
 */
export function TagsPanel({ ledgerId }: { ledgerId: string }) {
    const navigate = useNavigate();
    const { canEdit } = useLedgerRole(ledgerId);
    const list = useTagsList(ledgerId);
    const { tags, unusedCount, query, setQuery, shown, loading, failed, tagsQuery } = list;
    const flows = useTagDialogs({ ledgerId });
    const {
        dialog, setDialog, mergeNotice, setMergeNotice, onSaved, onMergeSaved,
        deleteTarget, setDeleteTarget, deleteMut, cleanupMut,
    } = flows;
    const rowMenu = useRowMenu<TagDto>();
    // A tag deleted or merged away takes its row's kebab with it: focus goes to
    // the next row's, the previous row's, or New tag (ADR-0023 §L).
    const newTagRef = useRef<HTMLButtonElement | null>(null);
    const rowControl = useRowRemovalFocus(useMemo(() => shown.map((t) => t.id), [shown]), newTagRef);
    // Remove N unused goes once its cleanup has left nothing unused: focus
    // goes on to New tag, beside it, not to the page (ADR-0023 §L).
    const cleanupControl = useFocusHandOff(() => newTagRef.current);

    const menuItems = (tag: TagDto) => tagRowMenu(tag, tags.length, {
        onOpenTransactions: (t) => void navigate({
            to: '/ledgers/$ledgerId/tags/$tagId',
            params: { ledgerId, tagId: t.id },
        }),
        onEdit: (t) => setDialog({ kind: 'edit', tag: t }),
        onMerge: (t) => setDialog({ kind: 'merge', tag: t }),
        onDelete: flows.askDelete,
    });

    return (
        <div className="space-y-4">
            <StructureToolbar
                noun="tags"
                query={query}
                onQuery={setQuery}
                createLabel={canEdit ? 'New tag' : undefined}
                onCreate={canEdit ? () => setDialog({ kind: 'create' }) : undefined}
                createRef={newTagRef}
                disabled={failed}
                pending={loading}
            >
                {canEdit && unusedCount > 0 ? (
                    <Button
                        ref={cleanupControl}
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => cleanupMut.mutate()}
                        pending={cleanupMut.isPending}
                        pendingLabel="Removing…"
                    >
                        {`Remove ${unusedCount} unused`}
                    </Button>
                ) : null}
            </StructureToolbar>

            {mergeNotice !== null ? (
                <p role="status" className="rounded border border-border bg-surface-muted/40 px-2 py-1 text-xs text-text-muted">
                    {mergeNotice}
                </p>
            ) : null}
            {cleanupMut.isError ? (
                <ActionError message={errorMessage(cleanupMut.error, 'Could not remove unused tags.')} />
            ) : null}

            {failed ? (
                <ListError
                    message={errorMessage(tagsQuery.error, 'Could not load tags.')}
                    onRetry={() => void tagsQuery.refetch()}
                />
            ) : loading ? (
                <ListLoading noun="tags" />
            ) : tags.length === 0 ? (
                <ListEmpty
                    message="No tags yet"
                    hint="Tags are labels you can put on any transaction, across accounts."
                    action={canEdit ? (
                        <Button type="button" variant="primary" size="sm" onClick={() => setDialog({ kind: 'create' })}>
                            New tag
                        </Button>
                    ) : undefined}
                />
            ) : shown.length === 0 ? (
                <ListNoMatches query={query} noun="tag" onClear={() => setQuery('')} />
            ) : (
                <Panel>
                    <ul className="divide-y divide-border">
                        {shown.map((tag) => (
                            <StructureRow
                                key={tag.id}
                                name={(
                                    <>
                                        <span
                                            aria-hidden
                                            className={cn(
                                                'size-dot-lg shrink-0 rounded-full border border-border/50',
                                                tag.color ? '' : 'bg-surface-hover',
                                            )}
                                            style={tag.color ? { backgroundColor: tag.color } : undefined}
                                        />
                                        <Link
                                            to="/ledgers/$ledgerId/tags/$tagId"
                                            params={{ ledgerId, tagId: tag.id }}
                                            className={rowLinkClass()}
                                        >
                                            {tag.name}
                                        </Link>
                                    </>
                                )}
                                count={transactionCountLabel(tag.transactionCount)}
                                menu={canEdit
                                    ? { label: `Actions for ${tag.name}`, onOpen: (anchor) => rowMenu.open(tag, anchor) }
                                    : undefined}
                                menuControl={rowControl(tag.id)}
                            />
                        ))}
                    </ul>
                </Panel>
            )}

            {rowMenu.menu ? (
                <ContextMenu
                    anchor={rowMenu.menu.anchor}
                    label={`Actions for ${rowMenu.menu.row.name}`}
                    items={menuItems(rowMenu.menu.row)}
                    onClose={rowMenu.close}
                />
            ) : null}

            {dialog?.kind === 'create' ? (
                <TagCreateDialog
                    ledgerId={ledgerId}
                    onClose={() => setDialog(null)}
                    onSaved={onSaved}
                />
            ) : null}
            {dialog?.kind === 'edit' ? (
                <TagEditDialog
                    ledgerId={ledgerId}
                    tag={dialog.tag}
                    allTags={tags}
                    onClose={() => setDialog(null)}
                    onSaved={onSaved}
                    onRequestMerge={(target, source) =>
                        setDialog({ kind: 'merge', tag: source, presetTargetId: target.id })}
                />
            ) : null}
            {dialog?.kind === 'merge' ? (
                <MergeTagDialog
                    ledgerId={ledgerId}
                    tag={dialog.tag}
                    allTags={tags}
                    presetTargetId={dialog.presetTargetId}
                    onClose={() => setDialog(null)}
                    onSaved={onMergeSaved}
                    onMerged={(summary) => setMergeNotice(mergeSummaryText(summary))}
                />
            ) : null}

            {deleteTarget ? (
                <ConfirmDialog
                    open
                    variant="danger"
                    title={`Delete “${deleteTarget.name}”?`}
                    confirmLabel="Delete"
                    isConfirming={deleteMut.isPending}
                    body={(
                        <TagDeleteBody
                            tag={deleteTarget}
                            error={deleteMut.isError ? errorMessage(deleteMut.error, 'Could not delete the tag.') : null}
                        />
                    )}
                    onConfirm={() => deleteMut.mutate(deleteTarget)}
                    onCancel={() => setDeleteTarget(null)}
                />
            ) : null}
            {flows.conflictDialog}
        </div>
    );
}
