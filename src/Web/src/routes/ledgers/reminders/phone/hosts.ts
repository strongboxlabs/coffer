import type { ComponentType } from 'react';

import type { UpcomingOccurrence } from '@/lib/types';

/**
 * What the phone Reminders page asks of the two screens that are not its own: the sheet that
 * posts or skips one occurrence, and the sheet that edits or creates a series. Each is drawn by
 * the component the page is given, so the page owns when one opens and what closes it, and the
 * host owns what is in it. A host that is not given draws nothing (the page still opens and
 * closes it: the state is the page's, so wiring a host in changes no behaviour here). The page
 * draws the desktop's own two components unless it is given others (`pageHosts.ts`).
 */
export interface OccurrenceHostProps {
    ledgerId: string;
    occ: UpcomingOccurrence;
    onClose: () => void;
    /** The post-action notice (catch-up skipped, a refusal) the Upcoming tab prints under the month. */
    onActed: (notice: string | null) => void;
}

export interface SeriesEditorHostProps {
    ledgerId: string;
    /** The series to edit, or null to create one. */
    reminderId: string | null;
    onClose: () => void;
    /** The series was saved: the page's reads are refreshed, and the host closes itself. */
    onSaved: () => void;
}

export interface RemindersPhoneHosts {
    occurrence?: ComponentType<OccurrenceHostProps>;
    seriesEditor?: ComponentType<SeriesEditorHostProps>;
}
