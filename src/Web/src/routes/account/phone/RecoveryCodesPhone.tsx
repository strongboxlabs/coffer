import { useRef, useState, type RefObject } from 'react';

import { RecoveryCodes } from '@/components/RecoveryCodes';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';

import { OnceShownSecretSheet } from '../../ledgers/phone/OnceShownSecretSheet';
import { useRecoveryCodes } from '../useRecoveryCodes';
import { SecuritySection } from './SecuritySection';
import { FAILURE } from './securityText';

/**
 * Account security, Recovery codes on a phone (ADR-0135, Account security as one page; ADR-0013, ADR-0105): "N of M remaining.",
 * with the desktop's warning once two or fewer are left, and Regenerate codes behind a confirm sheet
 * that refuses the browser's Back while the passkey tap it waits on is in flight. Regenerating ends
 * every other session, as the confirm says. The new codes open in the once-shown sheet (they are not
 * shown again), drawn by the recovery codes screen with its one acknowledgement; the sheet's docked
 * Continue waits on it.
 */
export function RecoveryCodesPhone() {
    const {
        statusQuery, status, regenerateMutation, regenError,
        confirming, setConfirming, freshCodes, dismissCodes,
    } = useRecoveryCodes();
    // The codes' Continue hands focus back here: the confirm that opened them is gone by then.
    const regenerateRef = useRef<HTMLButtonElement | null>(null);

    return (
        <SecuritySection
            title="Recovery codes"
            description="Single-use codes to sign in if you lose your authenticator."
        >
            <p className="text-sm text-text">
                {statusQuery.isLoading || status === undefined
                    ? 'Loading…'
                    : `${status.remaining} of ${status.total} remaining.`}
                {status && status.remaining <= 2 ? (
                    <span className="ml-1 text-state-warning">Running low — regenerate soon.</span>
                ) : null}
            </p>

            <Button
                ref={regenerateRef}
                type="button"
                variant="secondary"
                size="touch"
                className="w-full"
                onClick={() => setConfirming(true)}
                pending={regenerateMutation.isPending}
            >
                Regenerate codes
            </Button>

            {!confirming && regenError ? <p role="alert" className={FAILURE}>{regenError}</p> : null}

            <ConfirmDialog
                placement="sheet"
                open={confirming}
                title="Regenerate recovery codes?"
                body={(
                    <div className="space-y-2">
                        <p>
                            Your current codes stop working immediately, and every other session on
                            your account is signed out. You'll get a fresh set to save.
                        </p>
                        {regenError ? <p role="alert" className={FAILURE}>{regenError}</p> : null}
                    </div>
                )}
                confirmLabel="Regenerate"
                isConfirming={regenerateMutation.isPending}
                onConfirm={() => regenerateMutation.mutate()}
                onCancel={() => setConfirming(false)}
            />

            {freshCodes !== null ? (
                <FreshCodesSheet codes={freshCodes} onDone={dismissCodes} fallbackFocusRef={regenerateRef} />
            ) : null}
        </SecuritySection>
    );
}

/**
 * The new codes in the once-shown sheet: the recovery codes screen in the body (one column on 44px
 * rows, Copy and Download stacked, no Print: it stays on the desktop layout, ADR-0135 D6) and the sheet's
 * own docked Continue, off until the codes are acknowledged. The acknowledgement lives here, so a
 * sheet opened again starts unticked.
 */
function FreshCodesSheet({
    codes,
    onDone,
    fallbackFocusRef,
}: {
    codes: readonly string[];
    onDone: () => void;
    fallbackFocusRef: RefObject<HTMLElement | null>;
}) {
    const [acknowledged, setAcknowledged] = useState(false);
    return (
        <OnceShownSecretSheet
            title="Recovery codes"
            doneLabel="Continue"
            onDone={onDone}
            doneDisabled={!acknowledged}
            fallbackFocusRef={fallbackFocusRef}
        >
            <RecoveryCodes
                codes={codes}
                onAcknowledge={onDone}
                touch
                continueSlot="none"
                onAcknowledgedChange={setAcknowledged}
            />
        </OnceShownSecretSheet>
    );
}
