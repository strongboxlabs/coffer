import { Link } from '@tanstack/react-router';

import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';

import { useLeaveSheets } from './GoToLeave';

/** The link under the sentence: the desktop's accent text action at a 44px target and the note's 13px. */
const NOTE_LINK =
    '-ml-1 inline-flex min-h-control-44px items-center rounded px-1 text-[0.8125rem] font-medium text-accent underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';

/**
 * What a phone says where a task is still drawn only on the desktop layout (ADR-0135 D6): one 13px
 * sentence in the desktop's own shape ("Customise the Overview on the desktop layout."), and under it
 * a 44px link to the place the layout is chosen, System, Appearance. The sentence is its own element,
 * so a test or a screen reader reads it apart from the link.
 *
 * The link leaves any open sheet through `useLeaveSheets`, so Back from the next page does not land
 * on a spare history entry the sheet left behind. `link={false}` draws the sentence alone, for a page
 * that has no signed-in account to send the reader to (the first-run chooser: the link's target is a
 * signed-in page).
 */
export function DesktopOnlyNote({ sentence, link = true }: { sentence: string; link?: boolean }) {
    const leave = useLeaveSheets();
    return (
        <div>
            <p className={cn('text-text-muted', PHONE_FIELD_TEXT.note)}>{sentence}</p>
            {link ? (
                <Link to="/system" search={{ tab: 'appearance' }} className={NOTE_LINK} onClick={leave}>
                    Change the layout in System, Appearance →
                </Link>
            ) : null}
        </div>
    );
}
