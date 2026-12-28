import type { Ref } from 'react';

import { Button } from '@/components/ui/Button';

/**
 * The floating New transaction button, seated at the list's foot over its end spacer
 * (`PILL_END_SPACER`), above
 * the device's bottom inset. The wrapper takes no touches of its own, so a card behind its
 * empty width stays tappable. `wrapperRef` names the wrapper, whose top edge is how far up
 * the list the button covers (`pillCoverage`).
 */
export function NewTransactionPill({
    onClick,
    wrapperRef,
}: {
    onClick: () => void;
    wrapperRef?: Ref<HTMLDivElement>;
}) {
    return (
        <div ref={wrapperRef} className="pointer-events-none absolute inset-x-0 bottom-0 z-20 pb-safe">
            <div className="flex px-4 pb-fixed-12px">
                <Button
                    type="button"
                    size="touch"
                    onClick={onClick}
                    className="pointer-events-auto ml-auto rounded-full text-[0.9375rem] shadow-xl"
                >
                    {/* The register's own words: "+ New transaction" as text, not an icon. */}
                    <span aria-hidden>+</span>
                    New transaction
                </Button>
            </div>
        </div>
    );
}
