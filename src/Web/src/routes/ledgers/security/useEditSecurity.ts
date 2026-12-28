import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/lib/mutation';

import {
    ApiError,
    fetchSecurityComponents,
    patchSecurity,
    replaceSecurityComponents,
} from '@/lib/api';
import type { PatchSecurityRequest, SecurityComponent, SecurityDetail } from '@/lib/types';
import type { SecurityVersionAnswer } from '@/lib/types/security';
import { useEntityConflict } from '@/components/conflict/useEntityConflict';
import type { ModalPlacement } from '@/components/ui/Modal';
import { errorMessage } from '@/lib/errorMessage';
import { invalidateHomeReads } from '@/lib/registerInvalidation';

import { useSecurityForm } from '../components/SecurityForm';
import { securityConflictLines } from '../securityConflictLines';

// Edit security (ADR-0067, ADR-0126), apart from how it is drawn: the draft of the security's
// fields and classification, the look-through sleeves read that seeds the sleeves, and the save,
// which is two sequenced versioned requests. The desktop dialog and the phone sheet draw the same
// hook, so the sequence, the versions and the refusals are each one source.
//
// The save is a PATCH of the fields and then, for a multi-asset security (or one moved off it), a
// replace of the sleeves; the second sends the version the first answered. Query keys are the
// page's and the Overview's, unchanged.

/** The refusals the form shows beside the field they belong to (SecurityFormFields), so they are not told twice. */
const FIELD_CODES: ReadonlySet<string> = new Set([
    'security-duplicate-ticker', 'security-duplicate-cusip', 'security-name-required', 'security-share-decimals-invalid',
]);

/** What the editor's Save came to: sent, or the reader chose the security as it is now. */
type SaveOutcome = { discarded: false } | { discarded: true; current: SecurityDetail | null };

export interface UseEditSecurityArgs {
    ledgerId: string;
    securityId: string;
    initial: SecurityDetail;
    onClose: () => void;
    /** Use current was chosen: seat the page and this editor from `current` (null: it is gone). */
    onDiscarded: (current: SecurityDetail | null) => void;
    /** Where the stale-version dialog sits (Modal's): the desktop's centred one by default, a sheet
     *  on the phone. */
    conflictPlacement?: ModalPlacement;
}

export function useEditSecurity({
    ledgerId, securityId, initial, onClose, onDiscarded, conflictPlacement = 'centred',
}: UseEditSecurityArgs) {
    const queryClient = useQueryClient();

    const form = useSecurityForm(initial);
    const [isActive, setIsActive] = useState(initial.isActive);
    // Rich classification (ADR-0067).
    const [vehicleType, setVehicleType] = useState(initial.vehicleType ?? '');
    const [region, setRegion] = useState(initial.region ?? '');
    const [equitySize, setEquitySize] = useState(initial.equitySize ?? '');
    const [equityStyle, setEquityStyle] = useState(initial.equityStyle ?? '');
    const [fiDuration, setFiDuration] = useState(initial.fiDuration ?? '');
    const [fiCredit, setFiCredit] = useState(initial.fiCredit ?? '');
    const [taxCharacter, setTaxCharacter] = useState(initial.taxCharacter ?? '');

    // Look-through sleeves (ADR-0067) — loaded + persisted only for multi_asset.
    const wasMultiAsset = initial.assetClass === 'multi_asset';
    const [sleeves, setSleeves] = useState<SecurityComponent[]>([]);
    const componentsQuery = useQuery({
        queryKey: ['security-components', ledgerId, securityId],
        queryFn: () => fetchSecurityComponents(ledgerId, securityId),
        enabled: wasMultiAsset,
    });
    // Seeded once, in the render the sleeves first load in: a refetch while the editor is open
    // (window focus, another save) must not replace sleeves the person has been editing. Seeding in
    // the render, not an effect after it, leaves no moment where the read has landed and the
    // sleeves have not been taken from it.
    const [sleevesSeeded, setSleevesSeeded] = useState(false);
    if (componentsQuery.data !== undefined && !sleevesSeeded) {
        setSleevesSeeded(true);
        setSleeves(componentsQuery.data.map((r) => ({ ...r })));
    }
    // A multi-asset security's save replaces its sleeves with the editor's, so it waits until the
    // read has landed: before that the editor holds none, and a save would send an empty list over
    // the stored ones. A read that fails leaves the save refused, with the failure to read.
    const sleevesUnread = wasMultiAsset && !sleevesSeeded;
    const sleevesReadError = wasMultiAsset && !sleevesSeeded && componentsQuery.isError
        ? errorMessage(componentsQuery.error, 'Could not load the look-through sleeves.')
        : null;

    // The version the editor's form was read at, and then each request's answer (FU-100):
    // the PATCH and the component replace are sequenced, the second sends what the first
    // answered. Read inside the mutation, so a re-seat (Use current) is picked up.
    const conflict = useEntityConflict(conflictPlacement);
    const versionRef = useRef(initial.version);
    // The save is two requests. Once the first has committed, what it changed is saved
    // whatever the second comes to, and the page behind the editor must show it.
    const patchCommitted = useRef(false);
    const refreshAfterCommit = () => {
        queryClient.invalidateQueries({ queryKey: ['security', ledgerId, securityId] });
        queryClient.invalidateQueries({ queryKey: ['securities', ledgerId] });
        queryClient.invalidateQueries({ queryKey: ['security-components', ledgerId, securityId] });
        // The Active flag decides which securities Holdings performance lists when its
        // "Show inactive securities" box is unticked (ADR-0127 D13).
        queryClient.invalidateQueries({ queryKey: ['holdings-performance', ledgerId] });
        // An edited security can value its holdings differently, and the
        // sidebar's figures include their market value (FU-052), and so do
        // the home screen's.
        queryClient.invalidateQueries({ queryKey: ['accounts', ledgerId] });
        invalidateHomeReads(queryClient, ledgerId);
    };
    const patchMutation = useMutation({
        mutationFn: async (body: Omit<PatchSecurityRequest, 'version'>): Promise<SaveOutcome> => {
            patchCommitted.current = false;
            const patched = await conflict.guard<SecurityVersionAnswer, SecurityDetail>({
                noun: 'security',
                action: 'save',
                version: versionRef.current,
                send: (v) => patchSecurity(ledgerId, securityId, { ...body, version: v }),
                lines: (current) => securityConflictLines(body, current),
            });
            if (patched.discarded) return { discarded: true, current: patched.current };
            versionRef.current = patched.value.version;
            patchCommitted.current = true;
            // At once, not when the whole save ends: the second request may wait on the
            // reader's answer to a conflict, and the page behind the editor already differs.
            refreshAfterCommit();
            // Persist sleeves when this is — or was — a multi-asset security:
            // replace with the edited set when multi_asset, clear when switched away.
            const components = form.assetClass === 'multi_asset'
                ? sleeves
                : wasMultiAsset ? [] : null;
            if (components !== null) {
                const replaced = await conflict.guard<SecurityVersionAnswer, SecurityDetail>({
                    noun: 'security',
                    action: 'save',
                    version: versionRef.current,
                    send: (v) => replaceSecurityComponents(ledgerId, securityId, components, v),
                    // Keep mine sends only the sleeves again; the fields were saved by the
                    // first request and are not part of this one.
                    note: 'Your changes to the security\u2019s fields are saved. Only the sleeves are not: '
                        + 'Keep mine saves them now, Use current drops them.',
                });
                if (replaced.discarded) return { discarded: true, current: replaced.current };
                versionRef.current = replaced.value.version;
            }
            return { discarded: false };
        },
        onSuccess: (result) => {
            if (patchCommitted.current) refreshAfterCommit();
            if (result.discarded) {
                // Use current: the editor shows the security as it is now, nothing more is sent.
                onDiscarded(result.current);
                return;
            }
            onClose();
        },
    });

    const errorCode = patchMutation.error instanceof ApiError
        ? patchMutation.error.code
        : undefined;

    // Any other refusal, or a failure with no code, is told in a sentence of its own: the request
    // that failed may be the second, so the fields were saved and only the sleeves were not.
    const saveError = patchMutation.isError && !(errorCode !== undefined && FIELD_CODES.has(errorCode))
        ? errorMessage(patchMutation.error, 'Could not save the security.')
        : null;

    const saveDisabled = !form.isValid || sleevesUnread;

    /** Send the save. A press the form refuses, one before a multi-asset security's sleeves have landed,
     *  and one while a save is in flight each send nothing. */
    function submit() {
        if (saveDisabled || patchMutation.isPending) return;
        patchMutation.mutate({
            ...form.buildPatchShared(),
            isActive,
            // Classification (ADR-0067): '' clears each. Style axes are sent only
            // for their asset class so the other pair is cleared when switching.
            vehicleType,
            region,
            equitySize: form.assetClass === 'equity' ? equitySize : '',
            equityStyle: form.assetClass === 'equity' ? equityStyle : '',
            fiDuration: form.assetClass === 'fixed_income' ? fiDuration : '',
            fiCredit: form.assetClass === 'fixed_income' ? fiCredit : '',
            taxCharacter,
        });
    }

    return {
        form,
        isActive, setIsActive,
        vehicleType, setVehicleType,
        region, setRegion,
        equitySize, setEquitySize,
        equityStyle, setEquityStyle,
        fiDuration, setFiDuration,
        fiCredit, setFiCredit,
        taxCharacter, setTaxCharacter,
        sleeves, setSleeves,
        /** Why the sleeves could not be read, while that is what holds Save back; null otherwise. */
        sleevesReadError,
        /** The security was multi-asset when the editor opened. */
        wasMultiAsset,
        /** The asset class has been moved onto multi-asset from another: the sleeves it would need are
         *  edited only on the desktop layout, and a save would send an empty list. */
        switchedToMultiAsset: form.assetClass === 'multi_asset' && !wasMultiAsset,
        saveDisabled,
        submit,
        isPending: patchMutation.isPending,
        /** The server's code for the last refusal, which the form shows by the field it belongs to. */
        errorCode,
        /** The sentence for a failed save that no field shows; null for none. */
        saveError,
        /** The stale-version dialog, in the placement the host named. */
        conflictDialog: conflict.dialog,
    };
}
