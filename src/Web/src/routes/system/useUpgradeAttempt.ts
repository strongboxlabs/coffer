import { useState } from 'react';

import type { UpgradeStatus } from '@/lib/types';

import { attemptView, isActive } from './upgradeAttemptModel';

/**
 * What the Upgrade page of either layout has seen of the attempt since it opened, and the cards that
 * follow from it (`attemptView`). `dismiss` puts away a failure that changed nothing.
 */
export function useUpgradeAttempt(status: UpgradeStatus) {
    const [dismissed, setDismissed] = useState<string | null>(null);
    // Whether this page has seen an upgrade under way. Set while rendering, as it only ever
    // goes from false to true, so the frame that finishes the upgrade already knows.
    const [watched, setWatched] = useState(false);
    if (!watched && isActive(status.attempt)) setWatched(true);
    // Whether this page has seen the host blocked. The page that watched a failure keeps its card
    // only until the host stops saying blocked after having said it, which is `ack` having been run.
    const [sawBlocked, setSawBlocked] = useState(false);
    if (!sawBlocked && status.host.state === 'blocked') setSawBlocked(true);

    const view = attemptView(status, { dismissed, watched, sawBlocked });
    return {
        ...view,
        dismiss: () => {
            if (view.shown !== null) setDismissed(view.shown.startedAtUtc);
        },
    };
}
