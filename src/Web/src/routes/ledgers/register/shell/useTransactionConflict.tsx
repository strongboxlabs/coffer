import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef, useState, type ReactNode } from 'react';

import type { ModalPlacement } from '@/components/ui/Modal';
import { versionConflictOf } from '@/lib/api/transactionVersion';
import type { RegisterEntry, TransactionVersionConflict } from '@/lib/types';

import {
    TransactionConflictDialog,
    type ConflictAction,
    type ConflictChoice,
} from './TransactionConflictDialog';
import { SURVIVOR_GONE } from './transactionConflictWords';
import { describeEntries, type ConflictLabels, type ConflictLine } from './transactionConflictLines';

// One place that handles a write refused for a stale version (FU-100), for every
// single-header write: the bank and investment editors' save and merge, approve and
// delete. A page or editor wraps the request in `guard`; the dialog, the three choices
// and the retry loop live here and nowhere else.

export interface GuardArgs<T> {
    /** The header version the reader acted on, as the window showed it. */
    version: number;
    /** Sends the request against a version. Called again by Keep mine, with the current one. */
    send: (version: number, fromVersion?: number) => Promise<T>;
    /** A merge: the survivor (the route's `fromHeaderId`) and the version the reader saw of it.
     *  A 409 naming the survivor moves `fromVersion` alone; one naming the edited row moves
     *  `version`. */
    merge?: { survivorId: string; fromVersion: number };
    action: ConflictAction;
    /** The fields of the pending edit that differ from the transaction now. Omitted for a
     *  write that edits none (approve, delete). */
    lines?: (current: readonly RegisterEntry[]) => ConflictLine[];
}

/**
 * What a guarded write came to. `saved`: the request went through, here is its answer.
 * `discarded`: the reader chose Use current, and `entries` are the entries of `headerId` as
 * they are now (empty when it is gone), for the caller to re-seat the window from. `survivor`:
 * that header is the merge's survivor, not the row being edited, which stays as it was loaded.
 */
export type Guarded<T> =
    | { discarded: false; value: T }
    | { discarded: true; entries: RegisterEntry[]; headerId: string; survivor: boolean };

/**
 * A guarded write that answers with register entries, as the window's mutations hold it:
 * the entries to seat, and whether they are the current ones the reader chose over their
 * own edit (`discarded`) rather than the save's answer.
 */
export interface VersionedEntries {
    entries: RegisterEntry[];
    discarded: boolean;
    /** On a discard: the header `entries` belong to. */
    headerId?: string;
    /** On a discard: it is the merge's survivor, so the edited row is left as it was. */
    survivor?: boolean;
}

export function versionedResult(result: Guarded<RegisterEntry[]>): VersionedEntries {
    return result.discarded
        ? { entries: result.entries, discarded: true, headerId: result.headerId, survivor: result.survivor }
        : { entries: result.value, discarded: false };
}

/**
 * What an editor that owns its own save needs from its host page to handle a stale
 * version: the page's guard (one dialog for the register), the versions its window
 * shows now, and the names the dialog prints where the wire has ids.
 */
export interface EditorConflict {
    guard: UseTransactionConflict['guard'];
    versionOf: (headerId: string) => number;
    /** The same for a header that may be outside the window (a merge survivor): undefined then. */
    windowVersionOf: (headerId: string) => number | undefined;
    labels: ConflictLabels;
}

interface Asking {
    action: ConflictAction;
    gone: boolean;
    lines: ConflictLine[];
    survivor: boolean;
    summary: string;
    choose: (choice: ConflictChoice) => void;
}

export interface UseTransactionConflict {
    /**
     * Runs `send` at `version`. A 409 version conflict opens the dialog: Keep mine sends
     * again at the current version (and asks again if that conflicts too), Use current
     * resolves as `discarded`, Cancel rejects with the original refusal so the caller's
     * own failure path leaves the editor open. Any other error passes through untouched.
     */
    guard: <T>(args: GuardArgs<T>) => Promise<Guarded<T>>;
    /** Render once, anywhere in the host's tree. */
    dialog: ReactNode;
}

export function useTransactionConflict(
    /** Where the dialog sits (Modal's); the phone's registers ask for a sheet. */
    placement: ModalPlacement = 'centred',
): UseTransactionConflict {
    const queryClient = useQueryClient();
    const [asking, setAsking] = useState<Asking | null>(null);
    // What a survivor conflict taught about each merge survivor: its current version, or null
    // when it is gone. The editor's picked candidate still holds the version it had when picked,
    // so a retry after Cancel reads this instead of resending the stale one.
    const survivors = useRef(new Map<string, number | null>());

    const ask = useCallback(
        <T,>(conflict: TransactionVersionConflict, args: GuardArgs<T>, survivor: boolean) =>
            new Promise<ConflictChoice>((resolve) => {
                setAsking({
                    action: args.action,
                    gone: conflict.currentEntries.length === 0,
                    survivor,
                    summary: survivor ? describeEntries(conflict.currentEntries) : '',
                    lines: survivor ? [] : args.lines?.(conflict.currentEntries) ?? [],
                    choose: (choice) => {
                        setAsking(null);
                        resolve(choice);
                    },
                });
            }),
        [],
    );

    const guard = useCallback(
        async <T,>(args: GuardArgs<T>): Promise<Guarded<T>> => {
            let version = args.version;
            let fromVersion = args.merge?.fromVersion;
            if (args.merge !== undefined && survivors.current.has(args.merge.survivorId)) {
                const known = survivors.current.get(args.merge.survivorId);
                if (known === null || known === undefined) throw new Error(SURVIVOR_GONE);
                fromVersion = Math.max(known, args.merge.fromVersion);
            }
            for (;;) {
                try {
                    return { discarded: false, value: await args.send(version, fromVersion) };
                } catch (error) {
                    const conflict = versionConflictOf(error);
                    if (conflict === undefined) throw error;
                    // A merge names two headers; the 409 says which one moved.
                    const survivor = args.merge !== undefined && conflict.headerId === args.merge.survivorId;
                    if (survivor) {
                        survivors.current.set(
                            conflict.headerId, conflict.currentEntries.length === 0 ? null : conflict.currentVersion);
                        // The candidates the editor offered carry the old survivor version.
                        void queryClient.invalidateQueries({ queryKey: ['merge-candidates'] });
                        void queryClient.invalidateQueries({ queryKey: ['investment-merge-candidates'] });
                    }
                    const choice = await ask(conflict, args, survivor);
                    if (choice === 'cancel') throw error;
                    if (choice === 'current') {
                        return {
                            discarded: true, entries: conflict.currentEntries, headerId: conflict.headerId, survivor,
                        };
                    }
                    if (survivor) fromVersion = conflict.currentVersion;
                    else version = conflict.currentVersion;
                }
            }
        },
        [ask, queryClient],
    );

    return {
        guard,
        dialog: asking === null ? null : (
            <TransactionConflictDialog
                action={asking.action}
                gone={asking.gone}
                lines={asking.lines}
                survivor={asking.survivor}
                summary={asking.summary}
                onChoose={asking.choose}
                placement={placement}
            />
        ),
    };
}
