import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { deleteCsvMapping, fetchCsvMappings, updateCsvMapping } from '@/lib/api';
import { errorMessage } from '@/lib/errorMessage';
import { useMutation } from '@/lib/mutation';
import type { CsvMapping } from '@/lib/types';
import { useLedgerRole } from '@/lib/useLedgerRole';

/** What a layout's name is refused for when another layout already has it. */
export const LAYOUT_NAME_TAKEN = 'A layout is already called that.';

/** The date a layout was last changed, as every layout line prints it. */
export function layoutUpdatedOn(layout: CsvMapping): string {
    return new Date(layout.updatedAt).toLocaleDateString();
}

/**
 * The saved delimited-file layouts, where they can be pruned (Settings → Import layouts): the list, the
 * rename and the delete. The desktop panel and the phone's Import layouts both read it.
 *
 * <b>"Layout" here, "mapping" in the code and the API.</b> It is the word the user reaches for, and
 * the API path shipped in 0.76.0 — renaming that would break MCP clients for a vocabulary preference.
 *
 * A viewer reads the layouts and their documents, and renames or deletes none (the API refuses a viewer
 * both).
 */
export function useImportLayouts(ledgerId: string) {
    const queryClient = useQueryClient();
    const { canEdit } = useLedgerRole(ledgerId);
    const query = useQuery({
        queryKey: ['csv-mappings', ledgerId],
        queryFn: () => fetchCsvMappings(ledgerId),
    });
    const layouts = useMemo(() => query.data ?? [], [query.data]);

    const [renaming, setRenaming] = useState<CsvMapping | null>(null);
    const [deleting, setDeletingRaw] = useState<CsvMapping | null>(null);

    const refresh = () =>
        void queryClient.invalidateQueries({ queryKey: ['csv-mappings', ledgerId] });

    const remove = useMutation({
        mutationFn: (id: string) => deleteCsvMapping(ledgerId, id),
        onSuccess: () => { refresh(); setDeletingRaw(null); },
    });

    // Renaming sends the document back UNCHANGED alongside the new name: the update
    // endpoint replaces the whole row, so omitting it would blank the thing being
    // renamed.
    const rename = useMutation({
        mutationFn: (name: string) => updateCsvMapping(
            ledgerId, renaming!.id, name, renaming!.definitionYaml),
        onSuccess: () => { refresh(); setRenaming(null); },
    });

    return {
        canEdit,
        query, layouts,
        loading: query.isPending,
        loadError: query.isError ? errorMessage(query.error, 'Could not load the saved layouts.') : null,
        // Rename: pick a layout, name it, send.
        renaming, setRenaming,
        /** Renames the picked layout, sending its document back unchanged. */
        rename: (name: string) => rename.mutate(name),
        renamePending: rename.isPending,
        renameError: rename.isError ? errorMessage(rename.error, 'Could not rename the layout.') : null,
        /** Closes the rename, and forgets a failure it had. */
        closeRename: () => { setRenaming(null); rename.reset(); },
        /**
         * Why a name cannot be given to the layout being renamed, or null. Its OWN name is allowed —
         * renaming to it is a no-op, not a clash. That is the whole reason the rule belongs to the caller
         * rather than to the name dialog: saving a copy may not reuse any name, renaming may keep one.
         */
        renameProblem: (name: string): string | null => (renaming !== null && layouts
            .filter((l) => l.id !== renaming.id)
            .some((l) => l.name.toLowerCase() === name.toLowerCase())
            ? LAYOUT_NAME_TAKEN
            : null),
        // Delete: pick a layout, confirm.
        deleting,
        /**
         * Opens the delete question for a layout, or closes it with null. Either way a refusal the last
         * question met is forgotten, so the next layout's question never opens on another layout's error.
         */
        setDeleting: (layout: CsvMapping | null) => { remove.reset(); setDeletingRaw(layout); },
        deletePending: remove.isPending,
        deleteError: remove.isError ? errorMessage(remove.error, 'Could not delete the layout.') : null,
        /** Deletes the picked layout. */
        confirmDelete: () => { if (deleting !== null) remove.mutate(deleting.id); },
    };
}
