import { useNavigate, useParams } from '@tanstack/react-router';

import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { cn } from '@/lib/cn';
import { errorMessage } from '@/lib/errorMessage';
import type { TagDto } from '@/lib/types';
import { useLedgerRole } from '@/lib/useLedgerRole';

import { WindowedList } from '../../phone/useWindowedList';
import { PhoneListError, PhoneListLoading, PhoneListNoMatches } from '../../structure/phone/PhoneStructureStates';
import { StructureCard } from '../../structure/phone/StructureCard';
import { StructurePill } from '../../structure/phone/StructurePill';
import { useStructureScroll } from '../../structure/phone/StructureScroll';
import { StructureSearch } from '../../structure/phone/StructureSearch';
import { transactionCountLabel } from '../../structure/rowStyles';
import { ActionError, ListEmpty } from '../../structure/StructureStates';
import { mergeSummaryText } from '../mergeSummary';
import { TagDeleteBody } from '../TagDeleteBody';
import { tagRowMenu } from '../tagRowMenu';
import { useTagDialogs } from '../useTagDialogs';
import { useTagsList } from '../useTagsList';
import { TagCreateSheet, TagEditSheet, TagMergeSheet } from './TagSheets';

/** The empty ledger's hint, word for word the desktop's. */
const EMPTY_HINT = 'Tags are labels you can put on any transaction, across accounts.';

/**
 * The Tags tab of Structure on a phone (ADR-0135 D5, ADR-0111): the desktop tab's other drawing over the
 * same hooks (`useTagsList`: the ledger's tags and what a search keeps; `useTagDialogs` and the form
 * hooks beside it: create, edit, merge, delete and remove-unused). It is a leaf of `PhoneStructureFrame`,
 * which draws the title bar, the tabs and the scrolling region; this draws what is inside the tab.
 *
 * What it draws: the search; for an editor "Remove N unused" (a 48px button, no confirm, as on the
 * desktop) while any tag is unused; one flat card per tag (its 12px colour dot, name, then "N
 * transactions"). A tap on a card opens the tag's page; the 44px kebab opens the actions sheet, the
 * desktop menu's own items (Open transactions, Edit…, Merge…, Delete). A viewer has no kebab, no
 * Remove, and no New tag. The flows are sheets: New tag and Edit tag (partial), Merge (full height) and
 * the delete confirm.
 *
 * New tag is the floating pill, for a reader who can edit. An empty ledger says what the desktop says
 * with its own New tag button and no pill (the panel's button is then the one New control). A merge's
 * confirmation line and a failed Remove print above the list, where the reader is looking.
 * The cards are windowed against the frame's scroll container.
 */
export function TagsPhone() {
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const navigate = useNavigate();
    const { canEdit } = useLedgerRole(ledgerId);
    const list = useTagsList(ledgerId);
    const { tags, unusedCount, query, setQuery, shown, loading, failed, tagsQuery } = list;
    // Version conflicts (a stale delete) ask in a sheet.
    const flows = useTagDialogs({ ledgerId, placement: 'sheet' });
    const {
        dialog, setDialog, mergeNotice, setMergeNotice, onSaved, onMergeSaved,
        deleteTarget, setDeleteTarget, deleteMut, cleanupMut,
    } = flows;
    const { scrollParent } = useStructureScroll();

    const openTag = (tag: TagDto) => void navigate({
        to: '/ledgers/$ledgerId/tags/$tagId',
        params: { ledgerId, tagId: tag.id },
    });
    const menuItems = (tag: TagDto) => tagRowMenu(tag, tags.length, {
        onOpenTransactions: openTag,
        onEdit: (t) => setDialog({ kind: 'edit', tag: t }),
        onMerge: (t) => setDialog({ kind: 'merge', tag: t }),
        onDelete: flows.askDelete,
    });

    const empty = !loading && !failed && tags.length === 0;

    const renderRow = (tag: TagDto) => (
        <div className="px-4 pb-2">
            <StructureCard
                title={tag.name}
                badges={(
                    // The colour dot reads before the name; the card draws its badges after it, so the dot
                    // takes the first place in the row by order. It is decoration: the name says the rest.
                    <span
                        aria-hidden
                        className={cn(
                            'order-first size-dot-lg shrink-0 rounded-full border border-border/50',
                            tag.color ? '' : 'bg-surface-hover',
                        )}
                        style={tag.color ? { backgroundColor: tag.color } : undefined}
                    />
                )}
                secondary={transactionCountLabel(tag.transactionCount)}
                onOpen={() => openTag(tag)}
                // A reader who cannot edit has no menu at all.
                menuItems={canEdit ? menuItems(tag) : undefined}
            />
        </div>
    );

    return (
        <div className="space-y-3">
            <StructureSearch
                noun="tags"
                query={query}
                onQuery={setQuery}
                disabled={failed}
                pending={loading}
            >
                {canEdit && unusedCount > 0 ? (
                    <Button
                        type="button"
                        variant="secondary"
                        size="touch"
                        className="w-full"
                        onClick={() => cleanupMut.mutate()}
                        pending={cleanupMut.isPending}
                        pendingLabel="Removing…"
                    >
                        {`Remove ${unusedCount} unused`}
                    </Button>
                ) : null}
            </StructureSearch>

            {mergeNotice !== null ? (
                <p
                    role="status"
                    className="mx-4 rounded border border-border bg-surface-muted/40 px-3 py-2 text-[0.8125rem] text-text-muted"
                >
                    {mergeNotice}
                </p>
            ) : null}
            {cleanupMut.isError ? (
                <div className="px-4">
                    <ActionError message={errorMessage(cleanupMut.error, 'Could not remove unused tags.')} />
                </div>
            ) : null}

            {failed ? (
                <PhoneListError
                    message={errorMessage(tagsQuery.error, 'Could not load tags.')}
                    onRetry={() => void tagsQuery.refetch()}
                />
            ) : loading ? (
                <PhoneListLoading noun="tags" />
            ) : empty ? (
                <div className="px-4">
                    <ListEmpty
                        message="No tags yet"
                        hint={EMPTY_HINT}
                        action={canEdit ? (
                            <Button type="button" variant="primary" size="touch" onClick={() => setDialog({ kind: 'create' })}>
                                New tag
                            </Button>
                        ) : undefined}
                    />
                </div>
            ) : shown.length === 0 ? (
                <PhoneListNoMatches query={query} noun="tag" onClear={() => setQuery('')} />
            ) : (
                <WindowedList
                    rows={shown}
                    getRowKey={(tag) => tag.id}
                    renderRow={renderRow}
                    scrollParent={scrollParent}
                />
            )}

            {canEdit && !empty ? (
                <StructurePill label="New tag" onPress={() => setDialog({ kind: 'create' })} pending={loading} disabled={failed} />
            ) : null}

            {dialog?.kind === 'create' ? (
                <TagCreateSheet ledgerId={ledgerId} onClose={() => setDialog(null)} onSaved={onSaved} />
            ) : null}
            {dialog?.kind === 'edit' ? (
                <TagEditSheet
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
                <TagMergeSheet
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
                    placement="sheet"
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
