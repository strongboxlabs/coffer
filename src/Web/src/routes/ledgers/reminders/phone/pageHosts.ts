import { ReminderEditorDialog } from '../ReminderEditorDialog';
import { ReminderOccurrenceModal } from '../ReminderOccurrenceModal';
import type { RemindersPhoneHosts } from './hosts';

/**
 * The two screens the phone Reminders page opens, as the app draws them: the occurrence's post-or-skip
 * component and the series editor. Both are the desktop page's own components, which draw as
 * sheets on a phone (each reads the layout), so a post or a save sends the one body the desktop
 * sends. A test that is about the page and not the screen passes a stand-in through `hosts`.
 */
export const PAGE_HOSTS: RemindersPhoneHosts = {
    occurrence: ReminderOccurrenceModal,
    seriesEditor: ReminderEditorDialog,
};
