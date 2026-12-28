import type { ReactNode } from 'react';
import type { LinkOptions } from '@tanstack/react-router';

import { MainArea } from '@/components/ui/SidebarLayout';

import { PhoneTitleBar } from '../register/investment/phone/PhoneControls';

/**
 * One section of a page that is an index of sections on a phone (ADR-0135 D1): the page's title bar
 * with a back chevron and the crumb trail, then a body that scrolls. The trail is the whole crumb
 * path with the section last (`System / Appearance`): the earlier crumbs are the bar's crumb (each
 * may link) and the last is the bar's heading, the section's name.
 *
 * What the back chevron does is the caller's (`onBack`): the history rule lives with each area (a
 * section opened from the index steps back, one opened by address replaces to the index), so the page
 * never stacks two index entries. The Menu button is the index's, not a section's.
 *
 * `footer` is a dock under the scrolling body, a page's own docked actions (`PageFooterDock`): it
 * stays in view while the body scrolls, and the body then leaves the device's bottom inset to it.
 * `trailing` is a control of the page's own in the bar (Edit).
 */
export function PhoneSectionPage({
    trail,
    onBack,
    trailing,
    footer,
    children,
}: {
    trail: readonly { label: string; to?: LinkOptions }[];
    onBack: () => void;
    trailing?: ReactNode;
    footer?: ReactNode;
    children: ReactNode;
}) {
    const leaf = trail.length > 0 ? trail[trail.length - 1]!.label : null;
    return (
        <MainArea>
            <PhoneTitleBar
                accountName={leaf}
                trail={trail.slice(0, -1)}
                onBack={onBack}
                trailing={trailing}
            />
            <div className="relative min-h-0 flex-1">
                <div
                    role="region"
                    aria-label={leaf ?? 'Section'}
                    tabIndex={-1}
                    className="absolute inset-0 overflow-y-auto focus-visible:outline-none"
                >
                    <div className="space-y-4 px-4 pb-4 pt-4">{children}</div>
                    {footer === undefined ? <div className="pb-safe" /> : null}
                </div>
            </div>
            {footer}
        </MainArea>
    );
}
