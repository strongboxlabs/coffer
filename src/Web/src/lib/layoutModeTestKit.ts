import { act } from '@testing-library/react';
import { expect } from 'vitest';

import { PHONE_DEVICE_QUERY } from './layoutMode';

/**
 * What the layout rule's tests share: a described screen the rule's own query is evaluated
 * against, so a test says what the device is (its pointer and size) and not what the layout
 * should be.
 */

export interface Screen {
    pointer: 'coarse' | 'fine';
    width: number;
    height: number;
}

export const HANDSET: Screen = { pointer: 'coarse', width: 390, height: 844 };
export const TABLET: Screen = { pointer: 'coarse', width: 820, height: 1180 };
export const NARROW_DESKTOP_WINDOW: Screen = { pointer: 'fine', width: 400, height: 900 };
export const DESKTOP: Screen = { pointer: 'fine', width: 1440, height: 900 };

/**
 * Makes `window.matchMedia` answer the rule's query for `initial`; it knows only the features the
 * rule uses. The returned function changes the screen and fires `change` on every list, as a
 * browser does when a window is resized, a foldable opens or a tablet enters split view. The
 * caller restores `window.matchMedia` afterwards.
 */
export function installScreen(initial: Screen): (next: Screen) => void {
    let screenShape = initial;
    const matches = (query: string): boolean =>
        query.split(',').some((alternative) =>
            alternative.split(' and ').every((clause) => {
                const feature = /^\s*\(([a-z-]+):\s*([a-z]+|[0-9]+)(?:px)?\)\s*$/.exec(clause);
                if (feature === null) throw new Error(`unsupported media clause: ${clause}`);
                const [, name, value] = feature;
                if (name === 'pointer') return screenShape.pointer === value;
                if (name === 'max-width') return screenShape.width <= Number(value);
                if (name === 'max-height') return screenShape.height <= Number(value);
                throw new Error(`unsupported media feature: ${name}`);
            }),
        );
    const listeners = new Set<() => void>();
    window.matchMedia = ((query: string) => {
        expect(query).toBe(PHONE_DEVICE_QUERY);
        return {
            matches: matches(query),
            media: query,
            addEventListener: (_type: string, listener: () => void) => { listeners.add(listener); },
            removeEventListener: (_type: string, listener: () => void) => { listeners.delete(listener); },
        };
    }) as unknown as typeof window.matchMedia;
    return (next) => {
        screenShape = next;
        act(() => { for (const listener of [...listeners]) listener(); });
    };
}
