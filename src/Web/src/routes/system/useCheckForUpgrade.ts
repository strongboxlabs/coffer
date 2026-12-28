import { useState } from 'react';

import { checkForUpgrade } from '@/lib/api';
import { errorMessage } from '@/lib/errorMessage';
import { useMutation } from '@/lib/mutation';
import type { UpgradeStatus } from '@/lib/types';

/**
 * Check now: ask the server to look for a release. The same request on both layouts; `onStatus` takes
 * the answer. `error` is the page's one failure line for what it asked of the server: the desktop's
 * Upgrade button writes to it too (`setError`), the phone has no start, so only a check does.
 */
export function useCheckForUpgrade(onStatus: (next: UpgradeStatus) => void) {
    const [error, setError] = useState<string | null>(null);
    const check = useMutation({
        mutationFn: checkForUpgrade,
        onSuccess: (next) => { setError(null); onStatus(next); },
        onError: (err) => setError(errorMessage(err, 'Could not check for a release.')),
    });
    return { check, error, setError };
}
