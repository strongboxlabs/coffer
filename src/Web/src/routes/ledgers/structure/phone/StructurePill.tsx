import { createPortal } from 'react-dom';

import { Button } from '@/components/ui/Button';

import { useStructureScroll } from './StructureScroll';

/**
 * The floating "+ New ..." button of a Structure tab (ADR-0135, the phone Structure page): pinned at the bottom right of
 * the scrolling area, over the frame's end spacer, above the device's bottom inset. It is seated
 * as the Reminders page's New reminder pill is, and for the same reason: the page scrolls as one,
 * so the one button that makes a new row stays in reach at any depth of the list.
 *
 * It draws into the frame's pill slot (`StructureScrollContext`), a sibling of the scroll region,
 * so it floats over the list instead of scrolling with it; outside a frame (a test of a leaf
 * alone) it draws where it stands. Its wrapper takes no touches of its own, so a card behind its
 * empty width stays tappable.
 *
 * A leaf draws it only for a reader who may create (`useLedgerRole().canEdit`); the pill is
 * absent, not disabled, for a viewer. `pending` greys it while the list is on its way, and
 * `disabled` while the list has failed, as the desktop toolbar's New button is.
 */
export function StructurePill({ label, onPress, pending, disabled }: {
    /** What it makes, as the desktop's New button says it: "New account". */
    label: string;
    onPress: () => void;
    pending?: boolean;
    disabled?: boolean;
}) {
    const { pillSlot } = useStructureScroll();
    const pill = (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 pb-safe">
            <div className="flex px-4 pb-fixed-12px">
                <Button
                    type="button"
                    size="touch"
                    onClick={onPress}
                    pending={pending}
                    disabled={disabled}
                    className="pointer-events-auto ml-auto rounded-full text-[0.9375rem] shadow-xl"
                >
                    <span aria-hidden>+</span>
                    {label}
                </Button>
            </div>
        </div>
    );
    return pillSlot !== null ? createPortal(pill, pillSlot) : pill;
}
