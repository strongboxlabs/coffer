import { useId, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/lib/mutation';

import {
    ApiError,
    addSecurityPrice,
    deleteSecurityPrice,
    patchSecurityPrice,
} from '@/lib/api';
import type {
    CreateSecurityPriceRequest,
    PatchSecurityPriceRequest,
    SecurityDetail,
    SecurityPriceRow,
} from '@/lib/types';
import { useEntityConflict, type EntityGuarded } from '@/components/conflict/useEntityConflict';
import type { ModalPlacement } from '@/components/ui/Modal';
import { todayInputValue } from '@/lib/dates';
import { errorMessage as failureMessage } from '@/lib/errorMessage';
import { invalidateHomeReads } from '@/lib/registerInvalidation';

// Add, edit and delete of one price point (ADR-0114 D5, ADR-0126), apart from how it is drawn: the
// drafts, the currency's default, the three versioned writes, the delete confirmation and what a
// refusal says. The desktop dialog and the phone sheet draw the same hook, so a request body, a
// version and a refusal sentence are each one source.
//
// A price names its currency (ADR-0114 D5): an added one starts on the security's default (its
// latest price's currency, else the one its holding accounts agree on), an edited one on its own.
// With no default the field starts empty and must be filled; nothing defaults to USD.
//
// A price write checks and bumps the SECURITY's version (FU-100, ADR-0126). The version is the one
// the editor opened on, with the price it shows: a refetch of the page's security while the editor
// is open (another price written meanwhile) is not adopted, so the write conflicts instead of
// overwriting it.

export type PriceEditorMode = { kind: 'add' } | { kind: 'edit'; row: SecurityPriceRow };

export interface UsePriceEditorArgs {
    ledgerId: string;
    securityId: string;
    mode: PriceEditorMode;
    /** `SecurityPricesPage.defaultCurrencyCode`; null when nothing settles one, and undefined while
     *  the prices page has not arrived. */
    defaultCurrencyCode: string | null | undefined;
    /** Fired after a write settles, whatever it came to (the hook has already refreshed what it moves). */
    onClose: () => void;
    /** Where the stale-version dialog sits (Modal's): the desktop's centred one by default, a sheet
     *  on the phone. */
    conflictPlacement?: ModalPlacement;
}

/** The sentence a refused price write gets; null for no refusal. */
export function errorMessageForCode(code: string | undefined): string | null {
    switch (code) {
        case 'security-price-required':
            return 'Price must be a positive number.';
        case 'security-price-date-required':
            return 'Date is required.';
        case 'security-price-date-conflict':
            return 'A price for this date already exists. Edit that row instead, or pick a different date.';
        case 'security-price-high-low-invalid':
            return 'High must be greater than or equal to Low.';
        case 'security-price-not-in-security':
            return 'This price no longer exists. Close the dialog and reload Coffer.';
        case 'security-price-currency-required':
            return 'Name the currency this price is quoted in: the security has no price yet, and the accounts holding it do not share a currency to take.';
        case 'security-price-currency-invalid':
            return 'The currency must be a 3-letter code, such as USD or EUR.';
        case undefined:
        case null:
            return null;
        default:
            return 'Could not save the price.';
    }
}

/** The hint under the Currency field, when nothing settles the security's currency (an add with no default). */
export const CURRENCY_HINT_UNSETTLED =
    'Nothing settles this security\'s currency yet: it has no price, and the accounts holding it do not share one. Name the currency the price is quoted in.';

/** The hint under the Currency field otherwise. */
export const CURRENCY_HINT = 'The currency the price is quoted in, as a 3-letter code.';

export function usePriceEditor({
    ledgerId, securityId, mode, defaultCurrencyCode, onClose, conflictPlacement = 'centred',
}: UsePriceEditorArgs) {
    const queryClient = useQueryClient();
    const initial = mode.kind === 'edit' ? mode.row : null;

    const [priceDate, setPriceDate] = useState(() =>
        initial !== null
            ? initial.asOf.slice(0, 10)
            // The reader's own day: the UTC one is tomorrow in an evening west of UTC.
            : todayInputValue(),
    );
    const [priceStr, setPriceStr] = useState(() =>
        initial !== null ? String(initial.price) : '',
    );
    const [highStr, setHighStr] = useState(() =>
        initial?.high !== null && initial?.high !== undefined
            ? String(initial.high)
            : '',
    );
    const [lowStr, setLowStr] = useState(() =>
        initial?.low !== null && initial?.low !== undefined
            ? String(initial.low)
            : '',
    );
    const [volumeStr, setVolumeStr] = useState(() =>
        initial?.volume !== null && initial?.volume !== undefined
            ? String(initial.volume)
            : '',
    );
    const currencyId = useId();
    const currencyHintId = useId();
    const priceId = useId();
    const highId = useId();
    const lowId = useId();
    // What the reader typed, or null while they have typed nothing: until then the field
    // shows the prefill, which can arrive after the editor opens (the prices page may
    // still be loading when + Add price is pressed).
    const [typedCurrency, setCurrencyStr] = useState<string | null>(() =>
        initial !== null ? initial.currencyCode : null,
    );
    const currencyStr = typedCurrency ?? defaultCurrencyCode ?? '';

    const invalidate = () => {
        queryClient.invalidateQueries({
            queryKey: ['security', ledgerId, securityId],
        });
        queryClient.invalidateQueries({
            queryKey: ['security-prices', ledgerId, securityId],
        });
        queryClient.invalidateQueries({
            queryKey: ['securities', ledgerId],
        });
        // A price moves the market value of every account holding the
        // security, which the sidebar's figures include (FU-052), and the
        // home screen's balances (ADR-0079).
        queryClient.invalidateQueries({
            queryKey: ['accounts', ledgerId],
        });
        invalidateHomeReads(queryClient, ledgerId);
    };

    const conflict = useEntityConflict(conflictPlacement);
    const [openedVersion] = useState(
        () => queryClient.getQueryData<SecurityDetail>(['security', ledgerId, securityId])?.version,
    );
    const securityVersion = (): number => {
        if (openedVersion === undefined) throw new Error('The security has not loaded yet.');
        return openedVersion;
    };
    // Use current: the page shows the security as it is now and nothing more is sent.
    const settle = (result: EntityGuarded<unknown, SecurityDetail>) => {
        if (result.discarded) {
            if (result.current !== null)
                queryClient.setQueryData(['security', ledgerId, securityId], result.current);
        }
        invalidate();
        onClose();
    };

    const addMutation = useMutation({
        mutationFn: (body: Omit<CreateSecurityPriceRequest, 'version'>) =>
            conflict.guard<{ priceId: string }, SecurityDetail>({
                noun: 'security',
                action: 'save',
                version: securityVersion(),
                send: (v) => addSecurityPrice(ledgerId, securityId, { ...body, version: v }),
            }),
        onSuccess: settle,
    });
    const patchMutation = useMutation({
        mutationFn: (body: Omit<PatchSecurityPriceRequest, 'version'>) =>
            conflict.guard<void, SecurityDetail>({
                noun: 'security',
                action: 'save',
                version: securityVersion(),
                send: (v) => patchSecurityPrice(ledgerId, securityId, initial!.id, { ...body, version: v }),
            }),
        onSuccess: settle,
    });
    const deleteMutation = useMutation({
        mutationFn: () =>
            conflict.guard<void, SecurityDetail>({
                noun: 'security',
                action: 'delete',
                version: securityVersion(),
                send: (v) => deleteSecurityPrice(ledgerId, securityId, initial!.id, v),
            }),
        onSuccess: settle,
    });

    const [confirmDelete, setConfirmDelete] = useState(false);

    const busy =
        addMutation.isPending || patchMutation.isPending || deleteMutation.isPending;
    const failure = addMutation.error ?? patchMutation.error ?? deleteMutation.error;
    const errorCode = failure instanceof ApiError ? failure.code : undefined;
    // A refusal with a code has its sentence; a failure with none says what it can, never nothing.
    const errorMessage = errorMessageForCode(errorCode)
        ?? (failure ? failureMessage(failure, 'Could not save the price.') : null);

    const priceNum = Number(priceStr);
    const currency = currencyStr.trim().toUpperCase();
    // The symbol Price, High and Low show: the Currency field's, live as it is typed.
    // While the code is partial or not three characters, which the server refuses, the
    // formatter cannot take it and the fields show none (lib/money currencyAffix;
    // ADR-0114 D5, D14). A price is not money, so nothing here is rounded (ADR-0114 D15).
    const priceCurrency = currency.length > 0 ? currency : null;
    const saveDisabled =
        priceStr.trim().length === 0 ||
        Number.isNaN(priceNum) ||
        priceNum <= 0 ||
        priceDate.length === 0 ||
        currency.length === 0;

    /** Send the save: an add or an edit, as the mode says. A press with nothing to send, or one while a
     *  write is in flight, sends nothing. */
    function submit() {
        if (busy || saveDisabled) return;
        const high = highStr.trim().length === 0 ? null : Number(highStr);
        const low = lowStr.trim().length === 0 ? null : Number(lowStr);
        const volume = volumeStr.trim().length === 0 ? null : Number(volumeStr);

        // price_date is a calendar DATE (ADR-0070); send the bare YYYY-MM-DD the
        // date input already holds — the API binds it straight to a DateOnly.
        if (mode.kind === 'add') {
            addMutation.mutate({
                price: priceNum,
                priceDate,
                currencyCode: currency,
                high: high === null || Number.isNaN(high) ? null : high,
                low: low === null || Number.isNaN(low) ? null : low,
                volume: volume === null || Number.isNaN(volume) ? null : volume,
            });
        } else {
            patchMutation.mutate({
                price: priceNum,
                priceDate,
                // Sent only when changed: a PATCH leaves an absent field as it is.
                ...(currency !== initial?.currencyCode ? { currencyCode: currency } : {}),
                high: high === null || Number.isNaN(high) ? null : high,
                low: low === null || Number.isNaN(low) ? null : low,
                volume: volume === null || Number.isNaN(volume) ? null : volume,
            });
        }
    }

    /** Delete is only in edit mode and confirms before firing: the price is a single historical data
     *  point and the delete is reversible only via re-entry, so a deliberate confirmation is the gate. */
    function requestDelete() {
        if (mode.kind !== 'edit') return;
        setConfirmDelete(true);
    }

    /** The confirm's Delete: fires the delete, and the confirmation closes when it settles. */
    function confirmDeleteNow() {
        deleteMutation.mutate(undefined, { onSettled: () => setConfirmDelete(false) });
    }

    return {
        mode,
        /** The row being edited; null on an add. */
        initial,
        priceDate, setPriceDate,
        priceStr, setPriceStr,
        highStr, setHighStr,
        lowStr, setLowStr,
        volumeStr, setVolumeStr,
        /** The Currency field's text: what was typed, else the default. */
        currencyStr, setCurrencyStr,
        /** The code the save sends: trimmed, upper case. */
        currency,
        /** The code Price, High and Low show a symbol for, null while nothing is typed. */
        priceCurrency,
        /** The hint under Currency: the unsettled sentence for an add with no default, else the plain one. */
        currencyHint: initial === null && defaultCurrencyCode === null ? CURRENCY_HINT_UNSETTLED : CURRENCY_HINT,
        ids: { currencyId, currencyHintId, priceId, highId, lowId },
        saveDisabled,
        submit,
        /** A write is in flight. */
        busy,
        /** The delete specifically is in flight (the Delete button's own words). */
        isDeleting: deleteMutation.isPending,
        confirmDelete,
        requestDelete,
        confirmDeleteNow,
        cancelDelete: () => setConfirmDelete(false),
        errorCode,
        /** The sentence for the last refusal or failure; null for none. */
        errorMessage,
        /** The stale-version dialog, in the placement the host named. */
        conflictDialog: conflict.dialog,
    };
}
