import { useState } from 'react';
import { useParams } from '@tanstack/react-router';

import { PublicPhoneFrame } from '../../ledgers/phone/PublicPhoneFrame';
import { PUBLIC_CARD_BODY } from '../../publicCardBodies';
import {
    SetupChooserCard,
    SetupFormCard,
    SetupResultView,
    SetupUnavailableCard,
    SetupVerifyingCard,
} from '../SetupPage';
import { useSetupForm, useSetupInfo } from '../useSetupForm';

/** The chooser's restore handler on a phone: the card draws no restore there, so nothing calls it. */
const NO_RESTORE = () => {};

/**
 * First-run setup on a phone (ADR-0135): the public phone frame around the desktop's own cards, in
 * the desktop's order. The link is verified; then the chooser, which offers a new install and says
 * where a restore is done (a restore needs a backup file from a computer, so it is drawn only on
 * the desktop layout, ADR-0135 D6); then the create form; then the result, which is the page itself:
 * the recovery codes, then the welcome panel with the master key. No form and no ceremony is drawn
 * here: they are the cards' and `useSetupForm`'s, which also hold the layout for typed text, an
 * in-flight ceremony and the whole of the result.
 */
export function SetupPhone() {
    const { token } = useParams({ strict: false }) as { token: string };
    const infoQuery = useSetupInfo(token);

    if (infoQuery.isLoading) {
        return (
            <PublicPhoneFrame bodyClassName={PUBLIC_CARD_BODY.setupVerifying}>
                <SetupVerifyingCard />
            </PublicPhoneFrame>
        );
    }

    if (infoQuery.error !== null && infoQuery.error !== undefined) {
        return (
            <PublicPhoneFrame bodyClassName={PUBLIC_CARD_BODY.setupUnavailable}>
                <SetupUnavailableCard error={infoQuery.error} />
            </PublicPhoneFrame>
        );
    }

    return <SetupPhoneSteps token={token} />;
}

/** The chooser, then the create step. */
function SetupPhoneSteps({ token }: { token: string }) {
    const [creating, setCreating] = useState(false);

    if (creating) return <SetupPhoneCreate token={token} onBack={() => setCreating(false)} />;

    return (
        <PublicPhoneFrame bodyClassName={PUBLIC_CARD_BODY.setupChooser}>
            <SetupChooserCard onCreate={() => setCreating(true)} onRestore={NO_RESTORE} />
        </PublicPhoneFrame>
    );
}

/** The create step: the form, then (once the account is made) the result page. */
function SetupPhoneCreate({ token, onBack }: { token: string; onBack: () => void }) {
    const setup = useSetupForm(token);

    // `!= null`, not `!== null`: the desktop's own guard (an undefined response would slip past).
    if (setup.result != null) {
        return (
            <PublicPhoneFrame bodyClassName={PUBLIC_CARD_BODY.setupResult}>
                <SetupResultView setup={setup} />
            </PublicPhoneFrame>
        );
    }

    return (
        <PublicPhoneFrame bodyClassName={PUBLIC_CARD_BODY.setupForm}>
            <SetupFormCard setup={setup} onBack={onBack} />
        </PublicPhoneFrame>
    );
}
