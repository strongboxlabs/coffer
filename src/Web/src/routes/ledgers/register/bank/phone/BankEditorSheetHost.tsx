import { useState, type ComponentProps } from 'react';

import type { DisplayRow } from '@/lib/splitCollapse';
import type { AccountSummary, BankRow } from '@/lib/types';
import type { PayeeSuggestion } from '@/lib/types/payee';

import { bankEditSeed, type BankEditSource } from '../../../bank-edit/editSeed';
import type { TxnRowMode } from '../../../TxnRowEdit';
import type { BankEditorSession } from '../useBankEditorSession';
import { BankTxnEditorSheet } from './editor/BankTxnEditorSheet';

/** The row an edit is open on, as the register drew it: a plain row, or a split's lines. */
function editedSource(rows: readonly DisplayRow<BankRow>[], headerId: string): BankEditSource | null {
    for (const row of rows) {
        if (row.kind === 'txn' && row.txn.headerId === headerId) return { kind: 'txn', txn: row.txn };
        if (row.kind === 'split-parent' && row.legs[0]?.headerId === headerId) {
            return { kind: 'group', legs: row.legs };
        }
        // A split's lines seen as rows of their own are not what opens (the desktop draws the
        // editor in the parent's place and hides them).
    }
    return null;
}

/**
 * Where the phone bank register opens its editor for New, Edit and Duplicate: the editor session's
 * state (`useBankEditorSession`) drawn as the editor sheet (`BankTxnEditorSheet`), which is its own
 * full-height sheet and holds the draft.
 *
 * It is the desktop page's mount of `TxnRowEdit`, drawn on a phone: the same seeds (`bankEditSeed`
 * for an edit, a blank mode or the Duplicate's prefill for a new one), the same currency rule (a
 * category's rows are in the paying account's currency), and the same saves, the session's
 * `saveEdit` and `saveCreate`. Those saves are the register's own writes (`useBankRegisterActions`):
 * the PATCH or the merge at the version the editor opened on, Accept for a row awaiting review,
 * and the move of the row if it left its place in the window. So a body that goes out from here is
 * the body that goes out from the desktop row, and a version conflict opens the register's one
 * conflict dialog, which the page mounts after this host so it is drawn over the sheet it answers.
 *
 * An edit is seeded from the row the window shows (there is no read of its own here), once, when
 * it opens: the row it was seeded from is kept for as long as the edit is open, so a window that
 * reloads under the sheet without that row does not close it and drop the draft.
 *
 * A row the server marks read-only opens no editor (the row menu does not offer Edit on one); a
 * session that somehow names one draws nothing, as the desktop's row does.
 */
export function BankEditorSheetHost({
    ledgerId,
    accountId,
    accounts,
    accountPaths,
    payees,
    currency,
    isCategory,
    displayRows,
    editor,
    patchPending,
    createPending,
}: {
    ledgerId: string;
    accountId: string;
    accounts: readonly AccountSummary[] | undefined;
    accountPaths: Map<string, string>;
    payees: readonly PayeeSuggestion[] | undefined;
    /** The register account's currency; null until the account list has it. */
    currency: string | null;
    isCategory: boolean;
    displayRows: readonly DisplayRow<BankRow>[];
    editor: BankEditorSession;
    /** The register's PATCH or merge is in flight. */
    patchPending: boolean;
    /** The register's create is in flight. */
    createPending: boolean;
}) {
    const { editingHeaderId } = editor;
    const found = editingHeaderId === null ? null : editedSource(displayRows, editingHeaderId);

    // The source the open edit was seeded from, latched the first render that has it.
    const [kept, setKept] = useState<{ headerId: string; source: BankEditSource } | null>(null);
    if (editingHeaderId === null) {
        if (kept !== null) setKept(null);
    } else if (found !== null && kept?.headerId !== editingHeaderId) {
        setKept({ headerId: editingHeaderId, source: found });
    }
    const source = editingHeaderId === null
        ? null
        : kept?.headerId === editingHeaderId ? kept.source : found;

    if (currency === null || accounts === undefined) return null;

    if (editor.isCreatingNew) {
        return (
            <EditSheet
                key={`new:${editor.duplicateSource === null ? 'blank' : 'copy'}`}
                ledgerId={ledgerId}
                accounts={accounts}
                accountPaths={accountPaths}
                payees={payees ?? []}
                currency={currency}
                mode={{
                    kind: 'new',
                    sourceAccountId: accountId,
                    prefill: editor.duplicateSource ?? undefined,
                }}
                preEditBalance={false}
                onSaveCreate={(body) => void editor.saveCreate(body)}
                onCancel={editor.cancelEdit}
                isSaving={createPending}
                saveError={editor.saveError}
            />
        );
    }

    if (editingHeaderId === null || source === null) return null;
    const canonical = source.kind === 'group' ? source.legs[0]! : source.txn;
    if (canonical.isReadOnly) return null;
    return (
        <EditSheet
            key={`edit:${editingHeaderId}`}
            ledgerId={ledgerId}
            accounts={accounts}
            accountPaths={accountPaths}
            payees={payees ?? []}
            // On a category the rows are in the paying account's currency, not the register's.
            currency={isCategory ? canonical.currencyCode : currency}
            mode={bankEditSeed(source)}
            preEditBalance
            onSavePatch={(body) => void editor.saveEdit(canonical.headerId, body)}
            onCancel={editor.cancelEdit}
            isSaving={patchPending}
            saveError={editor.saveError}
        />
    );
}

/** One open editor. Its own component, so the seed is read when it mounts and a new key is a new draft. */
function EditSheet({ mode, ...rest }: Omit<ComponentProps<typeof BankTxnEditorSheet>, 'mode'> & {
    mode: TxnRowMode;
}) {
    // The seed is one object for the life of the sheet: the editor reads it once, and a host that
    // rebuilt it on each render would only make the next reader wonder.
    const [held] = useState(mode);
    return <BankTxnEditorSheet {...rest} mode={held} />;
}
