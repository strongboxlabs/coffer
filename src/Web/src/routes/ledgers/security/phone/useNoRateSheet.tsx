import { useCallback, useState, type ReactNode } from 'react';

import type { RateUnavailable } from '@/lib/types';

import { NoRateSheet } from '../../register/investment/phone/NoRate';

/**
 * The state behind a page's "no rate" figures: the desktop keeps the missing pair and day in a
 * tooltip, which a phone has no hover for, so a figure that waits on a rate is a button
 * (`NoRateButton`) that opens one sheet naming them. A page holds this once and hands `openNoRate`
 * to every figure it draws; `noRateSheet` is the sheet, drawn once, at the page's foot.
 */
export function useNoRateSheet(): { openNoRate: (missing: readonly RateUnavailable[]) => void; noRateSheet: ReactNode } {
    const [missing, setMissing] = useState<readonly RateUnavailable[] | null>(null);
    const close = useCallback(() => setMissing(null), []);
    return {
        openNoRate: setMissing,
        noRateSheet: missing !== null ? <NoRateSheet missing={missing} onClose={close} /> : null,
    };
}
