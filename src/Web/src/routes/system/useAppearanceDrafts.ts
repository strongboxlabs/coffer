import { useState } from 'react';

import type { SegmentedOption } from '@/components/ui/SegmentedControl';
import { useLayoutMode, type LayoutPreference } from '@/lib/layoutMode';
import {
    readStoredAccent, readStoredDensity, readStoredTheme,
    setAccent, setDensity, setTheme,
    type AccentId, type DensityId, type ThemeId,
} from '@/lib/theme';

// The layout preference is not staged with the rest: it repaints nothing on this
// page, and a phone user who picks Phone or Desktop wants the screens in that
// layout now, not after a Save (ADR-0132, ADR-0134). It lives in lib/layoutMode.ts,
// per browser.
export const LAYOUT_OPTIONS: readonly SegmentedOption<LayoutPreference>[] = [
    { value: 'auto', label: 'Automatic' },
    { value: 'desktop', label: 'Desktop' },
    { value: 'phone', label: 'Phone' },
];

/**
 * The Appearance section's state, for both layouts: the three STAGED axes (theme, colour
 * direction, density) and the one LIVE control, the layout.
 *
 * Selection moves a draft and Save commits (`apply`); `cancel` drops the draft. Applying on selection
 * would repaint the whole app on every tap, so a list of four themes would strobe it. Each preview
 * shows its own option against the APPLIED values of the other two axes (`applied*`), never the
 * drafts: see the panel for why that is the whole reason it reads as staged.
 *
 * The layout preference is not staged with the rest: it repaints nothing on this page, and a phone
 * user who picks Phone or Desktop wants the screens in that layout now, not after a Save
 * (ADR-0132, ADR-0134). It lives in lib/layoutMode.ts, per browser. Choosing the other layout swaps
 * this page for the other drawing at once, so an unsaved draft is dropped with the drawing that held it.
 */
export function useAppearanceDrafts() {
    const layoutMode = useLayoutMode();
    const [appliedTheme, setAppliedTheme] = useState<ThemeId>(() => readStoredTheme());
    const [appliedAccent, setAppliedAccent] = useState<AccentId>(() => readStoredAccent());
    const [appliedDensity, setAppliedDensity] = useState<DensityId>(() => readStoredDensity());
    const [draftTheme, setDraftTheme] = useState<ThemeId>(appliedTheme);
    const [draftAccent, setDraftAccent] = useState<AccentId>(appliedAccent);
    const [draftDensity, setDraftDensity] = useState<DensityId>(appliedDensity);

    const dirty =
        draftTheme !== appliedTheme
        || draftAccent !== appliedAccent
        || draftDensity !== appliedDensity;

    function apply() {
        setTheme(draftTheme);
        setAccent(draftAccent);
        setDensity(draftDensity);
        setAppliedTheme(draftTheme);
        setAppliedAccent(draftAccent);
        setAppliedDensity(draftDensity);
    }

    function cancel() {
        setDraftTheme(appliedTheme);
        setDraftAccent(appliedAccent);
        setDraftDensity(appliedDensity);
    }

    return {
        layoutPreference: layoutMode.preference,
        setLayoutPreference: layoutMode.setPreference,
        appliedTheme, appliedAccent, appliedDensity,
        draftTheme, setDraftTheme,
        draftAccent, setDraftAccent,
        draftDensity, setDraftDensity,
        dirty,
        apply,
        cancel,
    };
}
