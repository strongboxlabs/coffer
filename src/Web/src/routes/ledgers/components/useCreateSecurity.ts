import { useMutation } from '@/lib/mutation';

import { ApiError, createSecurity } from '@/lib/api';
import type { SecurityFormState } from './SecurityForm';

/**
 * The create flow of Add security, with no opinion on its frame (a dialog on
 * the desktop, a sheet on a phone): the one create request, its in-flight
 * state, and how a refusal is told.
 *
 * Save is allowed only for a valid form and never twice at once. A refusal the
 * server names with a code is shown by the form field it belongs to
 * (`errorCode`); any other failure is a sentence of its own (`errorMessage`).
 * On success `onCreated(securityId)` fires with the new id; the caller decides
 * what to refresh and what to close.
 */
export function useCreateSecurity({
    ledgerId,
    form,
    onCreated,
}: {
    ledgerId: string;
    form: Pick<SecurityFormState, 'isValid' | 'buildCreatePayload'>;
    onCreated: (securityId: string) => void;
}) {
    const mutation = useMutation({
        mutationFn: (body: ReturnType<SecurityFormState['buildCreatePayload']>) =>
            createSecurity(ledgerId, body),
        onSuccess: ({ securityId }) => onCreated(securityId),
    });

    const saveDisabled = !form.isValid;

    function submit() {
        if (saveDisabled || mutation.isPending) return;
        mutation.mutate(form.buildCreatePayload());
    }

    const errorCode = mutation.error instanceof ApiError ? mutation.error.code : undefined;
    const errorMessage = mutation.isError && errorCode === undefined
        ? (mutation.error as Error).message
        : null;

    return { submit, isPending: mutation.isPending, saveDisabled, errorCode, errorMessage };
}
