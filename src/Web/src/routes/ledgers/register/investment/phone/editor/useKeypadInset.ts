import { useEffect, useState } from 'react';

/**
 * How much of the bottom of the window the on-screen keyboard covers, in px: the part of
 * the layout viewport the visual viewport does not reach. A footer padded by it sits above
 * the keyboard. iOS Safari leaves the layout viewport as it was when the keyboard opens
 * (and ignores `interactive-widget`), so the footer would stay under it; a browser that
 * resizes the layout viewport itself (Android's) already ends the visual viewport at the
 * window's bottom, and this reads 0 there, so nothing is applied twice. 0 where there is no
 * visual viewport (a desktop test environment, an old browser).
 */
export function keypadInset(
    layoutHeight: number,
    visual: { height: number; offsetTop: number },
): number {
    return Math.max(0, Math.round(layoutHeight - visual.height - visual.offsetTop));
}

/** `enabled` false listens to nothing and reads 0, for a sheet with no field to type in. */
export function useKeypadInset(enabled = true): number {
    const [inset, setInset] = useState(0);
    useEffect(() => {
        const visual = window.visualViewport;
        if (!enabled || visual === null || visual === undefined) return undefined;
        const update = () => setInset(keypadInset(window.innerHeight, visual));
        update();
        visual.addEventListener('resize', update);
        visual.addEventListener('scroll', update);
        return () => {
            visual.removeEventListener('resize', update);
            visual.removeEventListener('scroll', update);
        };
    }, [enabled]);
    return enabled ? inset : 0;
}
