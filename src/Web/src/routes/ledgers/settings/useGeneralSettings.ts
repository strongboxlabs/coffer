import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useNavigate, useRouterState } from '@tanstack/react-router';

import {
    ApiError,
    checkLedgerConsistency,
    deleteLedger,
    fetchLedgerEvents,
    renameLedger,
    repairProjection,
} from '@/lib/api';
import type { ConsistencyMismatch, LedgerConsistencyReport } from '@/lib/types';
import { errorMessage } from '@/lib/errorMessage';
import { useMutation } from '@/lib/mutation';
import { invalidateLedgerRegister } from '@/lib/registerInvalidation';
import { useLeaveLedger } from '@/lib/useLeaveLedger';
import { useLedgerRole } from '@/lib/useLedgerRole';
import { useFocusWithinHandOff } from '@/components/ui/rowRemovalFocus';

import { projectionLabel } from './settingsModel';

/**
 * Where the arrival check strips the URL to once it has run: the desktop's General is the
 * default tab, so it writes no key (`{}`); the phone's General is a section reached by its
 * `tab`, so stripping to nothing would land the reader on the index and unmount the report
 * the check just drew (ADR-0135, the section routes).
 */
export type GeneralStripTarget = { tab?: 'general' };

/** The last repair that answered no report: its projection, and what is known of it. */
export interface UnreportedRepair {
    projection: string;
    /**
     * 'unchecked': its rewrite finished and its check did not, so what it set out to
     * rewrite stands. 'failed': its rewrite failed partway, and the part it rewrote stands.
     * 'unknown': no answer came back from it, and the server runs a repair that has begun
     * to the end whatever happens to the client, so it may still be running, and it refuses
     * another repair of the ledger until it has finished.
     */
    outcome: 'unchecked' | 'failed' | 'unknown';
}

/** What the last repair could not rewrite, with why. */
export interface NotRepaired {
    projection: string;
    items: ConsistencyMismatch[];
}

/**
 * The reads that show the ledger's consistency verdict, which a check and a repair
 * both record: the Overview's Problems widget (the stored verdict's "checked" time and
 * the outstanding problems), the navigation's attention dots, and the event log. Nothing of
 * the register.
 */
function invalidateVerdictReads(queryClient: QueryClient, ledgerId: string): void {
    void queryClient.invalidateQueries({ queryKey: ['home', ledgerId, 'consistency-state'] });
    void queryClient.invalidateQueries({ queryKey: ['home', ledgerId, 'outstanding'] });
    void queryClient.invalidateQueries({ queryKey: ['ledger-attention'] });
    void queryClient.invalidateQueries({ queryKey: ['ledger-events', ledgerId] });
}

/**
 * Settings → General: the ledger's identity (rename), its maintenance (check consistency and
 * repair, with the drift notice and the arrival check) and its deletion. The desktop panel and
 * the phone's General both read it; the drawings differ, the state and the writes are one.
 *
 * Rename and delete are owner-only (the API enforces this too), so anyone else is offered
 * neither (ADR-0023 §L). A repair is an owner's or an editor's: the server refuses anyone
 * else's before it rewrites anything, so a viewer is offered none.
 *
 * `stripTarget` is where the arrival check leaves the URL (see {@link GeneralStripTarget}).
 */
export function useGeneralSettings(
    ledgerId: string,
    { stripTarget = {} }: { stripTarget?: GeneralStripTarget } = {},
) {
    const queryClient = useQueryClient();
    const navigate = useNavigate();
    const { ledger, isOwner, canEdit } = useLedgerRole(ledgerId);

    const [name, setName] = useState<string | null>(null);
    const effectiveName = name ?? ledger?.name ?? '';
    // A rename that lands leaves the name unchanged from the one stored, which
    // disables Rename with focus on it; focus goes to the name field it waits
    // on (ADR-0023 §L).
    const nameRef = useRef<HTMLInputElement>(null);
    const [confirmingDelete, setConfirmingDelete] = useState(false);

    const renameMutation = useMutation({
        mutationFn: (next: string) => renameLedger(ledgerId, next),
        onSuccess: async () => {
            await queryClient.invalidateQueries({ queryKey: ['ledgers'] });
            setName(null); // fall back to the freshly-fetched name
        },
    });

    // The ledger is gone: leave it for the ledger list, which offers Create ledger. The
    // leave drops what the app held of the ledger, once nothing on screen shows it
    // (useLeaveLedger).
    const leaveLedger = useLeaveLedger(ledgerId);
    const deleteMutation = useMutation({
        mutationFn: () => deleteLedger(ledgerId),
        onSuccess: leaveLedger,
    });

    const trimmedName = effectiveName.trim();
    const nameChanged = ledger !== undefined && trimmedName !== ledger.name;
    const renameError = renameMutation.error
        ? errorMessage(renameMutation.error, 'Could not rename the ledger.')
        : null;
    const deleteError = deleteMutation.error
        ? errorMessage(deleteMutation.error, 'Could not delete the ledger.')
        : null;

    // What the last check or repair found, whichever answered last. A repair answers
    // every projection checked again, so its report replaces the check's without the
    // ledger being walked a second time.
    const [report, setReport] = useState<LedgerConsistencyReport | null>(null);
    // Each way a repair can answer no report, the report taken before it may no longer
    // describe the data, and what still disagrees is not known until the next check.
    const [unreportedRepair, setUnreportedRepair] = useState<UnreportedRepair | null>(null);
    // What the last repair could not rewrite, with why: only the quote currencies' repair
    // names any, a security Yahoo could not be asked about or did not answer for
    // (ADR-0114 D5). Shown beside the report until the next check or repair.
    const [notRepaired, setNotRepaired] = useState<NotRepaired | null>(null);
    const unreportedLabel = unreportedRepair === null
        ? ''
        : projectionLabel(unreportedRepair.projection);

    // The CHECK changes no figure, so it refreshes nothing of the register — running it
    // must not disturb an open register. Checking does not heal; repairing is a separate
    // action. It records its verdict, though, as the scheduled check does, so the reads
    // that show a verdict refetch. A new check clears the old report at the press. The
    // error of a repair before it goes as the check starts: it would otherwise stay with no
    // report beside it while the check runs, and under the check's result after, with
    // nothing to say which action it came from. The check's result, a report or its own
    // error, resets the repair, so that error does not come back.
    const consistencyMutation = useMutation({
        mutationFn: () => checkLedgerConsistency(ledgerId),
        onMutate: () => {
            setReport(null);
            setUnreportedRepair(null);
            setNotRepaired(null);
        },
        onSuccess: (checked) => {
            setReport(checked);
            invalidateVerdictReads(queryClient, ledgerId);
        },
        onSettled: () => {
            repairMutation.reset();
        },
    });

    // What a consistency check last found, so the panel can say so on arrival.
    //
    // Not only on the Notifications tab: that assumes the reader arrives by
    // following the link there — but the alert arrives out of band
    // (healthchecks.io, email), and someone acting on it opens Settings and lands
    // HERE, on the default tab, which would otherwise look entirely healthy. An
    // alert the product sends and then does not acknowledge in its own UI reads as
    // a false alarm, which is how a real finding gets ignored.
    //
    // Cheap: a bounded read of the event log, not the consistency walk. Running
    // the walk itself on mount is what the `check` param exists to avoid.
    const eventsQuery = useQuery({
        queryKey: ['ledger-events', ledgerId],
        queryFn: () => fetchLedgerEvents(ledgerId),
    });
    // resolvedAt is derived server-side from the surrounding rows, so a later
    // consistency.ok clears this without anything mutating the append-only log.
    const unresolvedDrift = eventsQuery.data?.find(
        (e) => e.eventKey === 'consistency.drift' && e.resolvedAt === null,
    );

    // Arriving from a drift notification runs the check once, so the finding hands
    // over its own fix instead of leaving the reader on a panel that shows nothing
    // until they press a button. The scheduled monitor already found the problem;
    // making them re-discover it by hand is the gap this closes.
    //
    // Deliberately NOT a plain mount effect. The check walks every position, so it
    // runs only when the URL asked for it, and the param is stripped immediately so a
    // refresh — or a back-navigation an hour later — does not silently re-run it.
    // Read from the LOCATION, not useSearch({ strict: false }): the typed hook resolves
    // against the nearest matched route, and hands back a search object without the
    // param wherever this is not itself the route component. The location is the
    // same in every case, and this is rendered inside a tab switch rather than
    // being routed to directly.
    const search = useRouterState({ select: (s) => s.location.search }) as {
        check?: boolean | string;
    };
    const requestedCheck = search.check === true || search.check === 'true';
    const consistencyRunRef = useRef(false);
    useEffect(() => {
        if (!requestedCheck || consistencyRunRef.current) return;
        consistencyRunRef.current = true;
        consistencyMutation.mutate();
        void navigate({ to: '.', search: stripTarget, replace: true });
        // consistencyMutation is a stable mutation object; including it would re-run
        // this on every render of a pending mutation. The strip target is read once, when the
        // check runs; a caller that builds it inline must not re-run the check.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [requestedCheck, navigate]);

    // One repair per projection, because every projection the report names has a
    // repair — the UI must never show whoever can write a problem with no way to fix it.
    // A repair rewrites stored rows, so the register surface refetches. It answers every
    // projection checked again and records that verdict, so the report shown becomes
    // its report, and the reads that show a verdict refetch. A repair whose check did not
    // finish answers no report: the one on screen was taken before the repair, so it goes,
    // and the panel says what is known. A repair that fails partway answers a 500, the
    // only error the server sends once the rewrite has begun, but what it rewrote before
    // failing stands and the server clears the verdict: the report on screen goes the same
    // way, with its Repair buttons, the error stays shown, and the same reads refetch. The
    // next check brings a report, and its Repair buttons, back. Any other error is no answer
    // from the repair (the connection dropped, or a proxy answered in the server's place:
    // 502, 503, 504, or a timeout of its own), and the server carries a repair that has
    // begun on to the end: the report goes the same way, and the panel says the repair may
    // still be running and is recorded when it finishes, rather than that it did not finish.
    // A repair refused before it starts answers a 4xx (a role that cannot write, a
    // projection the server does not know, a ledger not visible, a session that has
    // expired, a date that does not bind, another repair of the ledger still running) and
    // rewrites nothing: the report on screen still describes the data, so it stays, with
    // its Repair buttons, beside the refusal. A repair stopped because another change to
    // the ledger held it past the wait answers a 422 too (ledger-write-busy); what it
    // repaired before stands, which the server's sentence says, with repairing again as
    // the way to finish, so the report stays beside that sentence the same way.
    const repairMutation = useMutation({
        mutationFn: (projection: string) => repairProjection(ledgerId, projection),
        onMutate: () => {
            setNotRepaired(null);
        },
        onSuccess: (repaired) => {
            setNotRepaired(
                repaired.notRepaired.length > 0
                    ? { projection: repaired.projection, items: repaired.notRepaired }
                    : null,
            );
            setReport(repaired.after);
            setUnreportedRepair(
                repaired.after === null
                    ? { projection: repaired.projection, outcome: 'unchecked' }
                    : null,
            );
        },
        onError: (error, projection) => {
            if (error instanceof ApiError && error.status < 500) return;
            setReport(null);
            setUnreportedRepair({
                projection,
                outcome: error instanceof ApiError && error.status === 500 ? 'failed' : 'unknown',
            });
        },
        onSettled: () => {
            invalidateLedgerRegister(queryClient, ledgerId);
            invalidateVerdictReads(queryClient, ledgerId);
        },
    });

    // A repair that fails partway, answers nothing, or whose check after it did not finish
    // takes the report away with every control in it: the Repair pressed, another Repair
    // (pending, still a Tab stop), a link to what disagrees. Focus goes from whichever of
    // them held it to Check consistency, the next step, never to the page
    // (ADR-0023 §L). Only this render takes the report away, so the hand-off is here; a
    // Repair that goes while the report stays is the report component's.
    const checkButtonRef = useRef<HTMLButtonElement>(null);
    const reportHandOff = useFocusWithinHandOff(() => checkButtonRef.current);

    return {
        ledger, isOwner, canEdit,
        // Identity.
        name: effectiveName, setName, trimmedName, nameChanged, nameRef,
        rename: () => renameMutation.mutate(trimmedName),
        renameMutation, renameError,
        // Deletion.
        confirmingDelete, setConfirmingDelete,
        deleteMutation, deleteError,
        // Maintenance.
        report, unreportedRepair, unreportedLabel, notRepaired,
        unresolvedDrift,
        consistencyMutation, repairMutation,
        check: () => consistencyMutation.mutate(),
        repair: (projection: string) => repairMutation.mutate(projection),
        /** The projection whose Repair is in flight, if any. */
        repairing: repairMutation.isPending ? repairMutation.variables ?? null : null,
        checkButtonRef, reportHandOff,
    };
}
