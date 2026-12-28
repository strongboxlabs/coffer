import type { ReportAsOfPreset, ReportSpec } from '@/types/report';

import {
    AS_OF_PRESETS, AS_OF_PRESET_LABELS, asOfLabel, isAsOfDay, isFixedAsOf, resolveAsOf,
} from './asOf';

/**
 * The As of control of Account balances, Portfolio and Asset allocation (ADR-0118 D2) as
 * data: the presets each with the day it means today, the one a spec holds, and the
 * rules for a day of the reader's own. The As of popover and the phone's As of sheet
 * both read it.
 *
 * NEVER AFTER TODAY: there are no projected balances or holdings (ADR-0118, call 2). A
 * day later than today is not usable, which the server would refuse.
 */

/** What the control says when it is closed: the preset's label, or the fixed day. */
export const asOfButtonText = (spec: Pick<ReportSpec, 'asOf'>): string => asOfLabel(spec.asOf);

/** What the list says under it, since nothing else on screen would. */
export const AS_OF_HINT = 'A preset moves with the calendar when the report is saved. A date stays fixed.';

/** One preset of the list: its words, the day it means on `today`, and whether the spec holds it. */
export interface AsOfPresetRow {
    readonly preset: ReportAsOfPreset;
    readonly label: string;
    readonly day: string;
    readonly active: boolean;
}

/** The presets in the order the list shows them. A fixed day holds no preset. */
export function asOfPresetRows(spec: Pick<ReportSpec, 'asOf'>, today: string): AsOfPresetRow[] {
    const fixed = isFixedAsOf(spec.asOf);
    const current = spec.asOf ?? 'Today';
    return AS_OF_PRESETS.map((preset) => ({
        preset,
        label: AS_OF_PRESET_LABELS[preset],
        day: resolveAsOf(preset, today),
        active: !fixed && current === preset,
    }));
}

/** The day the date field opens on: the one the report holds when it holds one, else empty. */
export function initialAsOfDay(spec: Pick<ReportSpec, 'asOf'>): string {
    return isFixedAsOf(spec.asOf) ? spec.asOf ?? '' : '';
}

/** Whether a typed day can be applied: a whole day on the calendar, no later than today. */
export const asOfDayUsable = (day: string, today: string): boolean => isAsOfDay(day) && day <= today;

/** The patch a choice writes: a preset by its name, or a day. */
export const asOfPatch = (asOf: string): Partial<ReportSpec> => ({ asOf });
