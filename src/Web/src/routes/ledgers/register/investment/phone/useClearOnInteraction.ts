import { useEffect } from 'react';

/**
 * Calls `clear` once, on the person's next touch, press or wheel, while `active`. The
 * phone has no keyboard focus to move off an arrival's row, so the outline the arrival
 * drew stays until the person does something with the page. Scrolling the list under a
 * finger is a touch, so it ends the outline too; the arrival's own scroll is not an
 * interaction and is not listened to.
 */
export function useClearOnInteraction(active: boolean, clear: () => void): void {
    useEffect(() => {
        if (!active) return;
        const events = ['pointerdown', 'wheel', 'touchmove'] as const;
        const onInteract = () => clear();
        for (const name of events) document.addEventListener(name, onInteract, { capture: true, passive: true });
        return () => {
            for (const name of events) document.removeEventListener(name, onInteract, { capture: true });
        };
    }, [active, clear]);
}
