import { useCallback, useState, type ReactNode } from 'react';

import type { ModalPlacement } from '@/components/ui/Modal';
import { entityConflictOf } from '@/lib/api/entityVersion';
import type { EntityVersionConflict } from '@/lib/types';

import type { ConflictLine } from './conflictLines';
import {
    EntityConflictDialog,
    type EntityConflictAction,
    type EntityConflictChoice,
} from './EntityConflictDialog';

// One place that handles a write refused for a stale version (FU-100, ADR-0126), for
// accounts, categories, tags, securities, reminders and budget targets. A page or
// editor wraps the request in `guard`; the dialog, the three choices and the retry
// loop live here and nowhere else. The transactions' own hook is useTransactionConflict.

export interface EntityGuardArgs<T, C> {
    /** The thing's name in a sentence: account, category, tag, security, reminder, budget target. */
    noun: string;
    action: EntityConflictAction;
    /** The version the reader acted on, as the editor or list holds it now. */
    version: number;
    /** Sends the request against a version. Called again by Keep mine, with the current one. */
    send: (version: number) => Promise<T>;
    /** The fields of the pending edit that differ from the thing now; omitted for a write
     *  that edits none (a delete, a toggle, a move). Not called when the thing is gone. */
    lines?: (current: C) => ConflictLine[];
    /** For a thing with no row until it is first written, a budget cell: how it reads while
     *  it has none. A conflict that finds no row is then not a deletion (a write at version
     *  0 creates it), so Keep mine stays offered, against that version, and the dialog says
     *  the entry was cleared meanwhile. Omit for a thing that, once gone, cannot be written. */
    absent?: C;
    /** What the reader should know besides the fields: of a save that is half done, which
     *  part is already saved. Shown under the fields; it replaces the "none differ" sentence. */
    note?: string;
}

/**
 * What a guarded write came to. `saved`: the request went through, here is its answer.
 * `discarded`: the reader chose Use current, and `current` is the thing as it is now
 * (null when it is gone), for the caller to re-seat its editor or list from.
 */
export type EntityGuarded<T, C> =
    | { discarded: false; value: T }
    | { discarded: true; current: C | null; conflict: EntityVersionConflict };

interface Asking {
    noun: string;
    action: EntityConflictAction;
    gone: boolean;
    cleared: boolean;
    note?: string;
    lines: ConflictLine[];
    choose: (choice: EntityConflictChoice) => void;
}

export interface UseEntityConflict {
    /**
     * Runs `send` at `version`. A 409 version conflict opens the dialog: Keep mine sends
     * again at the current version (and asks again if that conflicts too), Use current
     * resolves as `discarded`, Cancel rejects with the original refusal so the caller's
     * own failure path leaves the editor open. Any other error passes through untouched.
     */
    guard: <T, C = unknown>(args: EntityGuardArgs<T, C>) => Promise<EntityGuarded<T, C>>;
    /** Render once, anywhere in the host's tree (beside the editor's modal, not inside it). */
    dialog: ReactNode;
}

export function useEntityConflict(
    /** Where the dialog sits (Modal's); a phone host asks for a sheet. */
    placement: ModalPlacement = 'centred',
): UseEntityConflict {
    const [asking, setAsking] = useState<Asking | null>(null);

    const ask = useCallback(
        <T, C>(conflict: EntityVersionConflict, args: EntityGuardArgs<T, C>) =>
            new Promise<EntityConflictChoice>((resolve) => {
                const missing = conflict.current === null || conflict.current === undefined;
                const cleared = missing && args.absent !== undefined;
                const gone = missing && !cleared;
                setAsking({
                    noun: args.noun,
                    action: args.action,
                    gone,
                    cleared,
                    note: args.note,
                    lines: gone ? [] : args.lines?.((missing ? args.absent : conflict.current) as C) ?? [],
                    choose: (choice) => {
                        setAsking(null);
                        resolve(choice);
                    },
                });
            }),
        [],
    );

    const guard = useCallback(
        async <T, C = unknown>(args: EntityGuardArgs<T, C>): Promise<EntityGuarded<T, C>> => {
            let version = args.version;
            for (;;) {
                try {
                    return { discarded: false, value: await args.send(version) };
                } catch (error) {
                    const conflict = entityConflictOf(error);
                    if (conflict === undefined) throw error;
                    const choice = await ask(conflict, args);
                    if (choice === 'cancel') throw error;
                    if (choice === 'current') {
                        return {
                            discarded: true,
                            current: (conflict.current ?? null) as C | null,
                            conflict,
                        };
                    }
                    version = conflict.currentVersion;
                }
            }
        },
        [ask],
    );

    return {
        guard,
        dialog: asking === null ? null : (
            <EntityConflictDialog
                noun={asking.noun}
                action={asking.action}
                gone={asking.gone}
                cleared={asking.cleared}
                note={asking.note}
                lines={asking.lines}
                onChoose={asking.choose}
                placement={placement}
            />
        ),
    };
}
