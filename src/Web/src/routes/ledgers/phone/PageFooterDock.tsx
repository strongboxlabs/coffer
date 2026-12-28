import type { ReactNode } from 'react';

import { ActionFooter, type ActionFooterProps } from '@/components/ui/ActionFooter';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';

/**
 * The stacked `ActionFooter` docked to the bottom of a page rather than of a sheet: Appearance
 * draws it while a draft differs from the saved values ("Not saved yet ..." over Cancel and Save,
 * in equal halves). It is a block of its own under the page's scrolling body, so it stays in view
 * while the body scrolls (`PhoneSectionPage`'s `footer`), and it leaves the device's bottom inset
 * under the buttons. The page draws it only while it has something to commit.
 *
 * The slots are `ActionFooter`'s own (cancel, confirm, a pending label and the rest), and `note` is
 * the desktop's sentence, printed at the phone's 13px.
 */
export function PageFooterDock({ note, ...footer }: Omit<ActionFooterProps, 'layout' | 'dialog' | 'className' | 'note'> & { note?: ReactNode }) {
    return (
        <div className="flex-none border-t border-border bg-surface pb-safe">
            <div className="px-4 pb-3 pt-2">
                <ActionFooter
                    {...footer}
                    layout="stacked"
                    note={note === undefined || note === null ? undefined : <span className={PHONE_FIELD_TEXT.note}>{note}</span>}
                />
            </div>
        </div>
    );
}
