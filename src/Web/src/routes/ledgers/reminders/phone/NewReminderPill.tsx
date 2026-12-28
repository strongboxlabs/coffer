import { Button } from '@/components/ui/Button';

/**
 * The floating New reminder button of the List tab, seated as the register's New transaction
 * pill is: at the foot of the scrolled page, over its end spacer, above the device's bottom
 * inset. The wrapper takes no touches of its own, so a card behind its empty width stays
 * tappable.
 */
export function NewReminderPill({ onClick }: { onClick: () => void }) {
    return (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 pb-safe">
            <div className="flex px-4 pb-fixed-12px">
                <Button
                    type="button"
                    size="touch"
                    onClick={onClick}
                    className="pointer-events-auto ml-auto rounded-full text-[0.9375rem] shadow-xl"
                >
                    <span aria-hidden>+</span>
                    New reminder
                </Button>
            </div>
        </div>
    );
}
