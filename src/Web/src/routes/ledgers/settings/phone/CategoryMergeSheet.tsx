import { useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { useRouter } from '@tanstack/react-router';

import type { AccountSummary, CategoryNode } from '@/lib/types';
import { useLedgerRole } from '@/lib/useLedgerRole';

import { leaveSheetsThen } from '../../phone/GoToLeave';
import { AccountCategorySheet } from '../../register/investment/phone/editor/AccountCategorySheet';
import { EditorFooter } from '../../register/investment/phone/editor/EditorFooter';
import { EditorSheetFrame } from '../../register/investment/phone/editor/EditorSheetFrame';
import { PickerRow } from '../../register/investment/phone/editor/PickerRow';
import { MergeRefusalText } from '../categoryDialogParts';
import type { CategoryMergeSummary } from '../mergeSummary';
import { KIND_LABEL, useMergeCategory } from '../useCategoryDialogs';

const PARAGRAPH = 'rounded border border-border bg-surface-muted/40 p-3 text-[0.8125rem] leading-[1.45] text-text-muted';
const STRONG = 'font-medium text-text';

/**
 * Merge a category on a phone (ADR-0135 D5): the desktop dialog's other drawing over the same hook
 * (`useMergeCategory`: the eligible targets, the kind change, the write and what a refusal says), as
 * one full-height sheet. A save sends the body the dialog sends: the target, and the version of the
 * category being folded away.
 *
 * The target is a picker row opening `AccountCategorySheet`, which draws no All / Accounts /
 * Categories bar here because only categories are eligible, and is not narrowed by kind: a merge
 * across kinds is the one way to reclassify a category. Once a target is chosen the sheet says what
 * moves, what happens to budget targets and, across kinds, what changes in the totals, in the
 * desktop's words at 13px, above the footer. Merge is the desktop's primary button, not the danger
 * one, off until a target is chosen, "Merging…" while it is sent. A refusal prints in the footer;
 * for a missing rate it names the month and the pair and carries the link to the rates, which
 * leaves the sheet without leaving a spare history entry behind.
 */
export function CategoryMergeSheet({
    ledgerId, node: opened, accounts, onClose, onSaved, onMerged,
}: {
    ledgerId: string;
    node: CategoryNode;
    accounts: readonly AccountSummary[];
    onClose: () => void;
    onSaved: () => void;
    /** What the merge did, for the list's confirmation line. */
    onMerged?: (summary: CategoryMergeSummary) => void;
}) {
    const merge = useMergeCategory({
        ledgerId, node: opened, accounts, onClose, onSaved, onMerged, placement: 'sheet',
    });
    const { node, target, targetName, txns, kids } = merge;
    const { ledger } = useLedgerRole(ledgerId);
    const [picking, setPicking] = useState(false);
    const saveRef = useRef<HTMLButtonElement | null>(null);
    const sourcePath = merge.categoryPath(node.id, node.name);

    return (
        <>
            <EditorSheetFrame
                title={`Merge “${sourcePath}”`}
                subtitle={ledger?.name ?? ''}
                pending={merge.isPending}
                onClose={onClose}
                bodySections={!merge.hasTarget ? (
                    <p className="text-[0.9375rem] leading-[1.45] text-text-muted">
                        There’s no other category to merge into. Create one first, or
                        move this category instead.
                    </p>
                ) : (
                    <>
                        <PickerRow
                            label="Merge into"
                            value={targetName}
                            placeholder="Pick a category…"
                            pending={merge.isPending}
                            onOpen={() => setPicking(true)}
                        />
                        {targetName !== null ? (
                            <p className={PARAGRAPH}>
                                Moves{' '}
                                <span className={STRONG}>{txns} transaction{txns === 1 ? '' : 's'}</span>
                                {kids > 0 ? (
                                    <> and <span className={STRONG}>{kids} sub-categor{kids === 1 ? 'y' : 'ies'}</span></>
                                ) : null}{' '}
                                into <span className={STRONG}>{targetName}</span>, then
                                deactivates “{sourcePath}”. Reactivating it later
                                makes it selectable again, but it comes back empty: nothing moves back.
                            </p>
                        ) : null}
                        {targetName !== null ? (
                            // The merge moves a number somebody typed (ADR-0099), so it says so before it does.
                            <p className={PARAGRAPH}>
                                Budget targets move too. Where both categories have one for the same
                                month they are added together. A category and what is beneath it cannot
                                both have a target for a month, so where the merge would cause that, the
                                target on the lower category is dropped.
                            </p>
                        ) : null}
                        {merge.kindChanges && target !== null ? (
                            <p className="rounded border border-state-warning/40 bg-state-warning-soft p-3 text-[0.8125rem] leading-[1.45] text-text">
                                These are different kinds. Those{' '}
                                <span className="font-medium">{txns} transaction{txns === 1 ? '' : 's'}</span>{' '}
                                move from{' '}
                                <span className="font-medium">{KIND_LABEL[node.categoryKind] ?? node.categoryKind}</span>{' '}
                                to{' '}
                                <span className="font-medium">{KIND_LABEL[target.categoryKind ?? ''] ?? target.categoryKind}</span>,
                                which changes the totals they count towards — for their whole history,
                                not just this month. This is the intended way to reclassify a category;
                                it is only worth being sure it is what you meant.
                            </p>
                        ) : null}
                    </>
                )}
                footer={(
                    <EditorFooter
                        reasons={[]}
                        summary={null}
                        saveError={null}
                        leading={merge.error !== null ? (
                            <div
                                role="alert"
                                className="rounded border border-state-danger/40 bg-state-danger-soft px-2.5 py-2 text-[0.8125rem] leading-[1.4] text-state-danger"
                            >
                                <LeaveSheetsOnLink>
                                    <MergeRefusalText refusal={merge.error} ledgerId={ledgerId} />
                                </LeaveSheetsOnLink>
                            </div>
                        ) : undefined}
                        onCancel={onClose}
                        onSave={merge.submit}
                        saveRef={saveRef}
                        saveLabel="Merge"
                        savingLabel="Merging…"
                        saveBlocked={merge.targetId === null}
                        pending={merge.isPending}
                        submittingNow={merge.isPending}
                    />
                )}
                besideSheets={picking ? (
                    <AccountCategorySheet
                        title="Merge into"
                        searchPlaceholder="Pick a category…"
                        accounts={accounts}
                        isEligible={merge.isEligible}
                        frequent={null}
                        valueId={merge.targetId}
                        onPick={(id) => { merge.setTargetId(id); setPicking(false); }}
                        onClose={() => setPicking(false)}
                    />
                ) : null}
            />
            {/* A sibling of the sheet, never inside it: the sheet stays open under the question. */}
            {merge.conflictDialog}
        </>
    );
}

/**
 * Makes a link inside the children leave the open sheets first (`leaveSheetsThen`), so Back from the
 * page it opens does not land on the sheet's own history entry. A modified tap (a new tab) and a
 * link without an address are the browser's.
 */
function LeaveSheetsOnLink({ children }: { children: ReactNode }) {
    const router = useRouter();
    const onClick = (event: MouseEvent<HTMLElement>) => {
        // The anchor pressed, read from the event's path, stopping at this wrapper.
        const path = event.nativeEvent.composedPath();
        const inside = path.slice(0, path.indexOf(event.currentTarget));
        const anchor = inside.find((node): node is HTMLAnchorElement => node instanceof HTMLAnchorElement) ?? null;
        if (anchor === null || event.defaultPrevented || event.button !== 0) return;
        if (event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return;
        const target = anchor.getAttribute('target');
        const href = anchor.getAttribute('href');
        if ((target !== null && target !== '_self') || href === null) return;
        event.preventDefault();
        leaveSheetsThen(() => { void router.navigate({ href }); });
    };
    return <span onClick={onClick}>{children}</span>;
}
