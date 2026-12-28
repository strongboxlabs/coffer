import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    coerceLayoutPreference,
    holdLayout,
    LAYOUT_STORAGE_KEY,
    PHONE_DEVICE_QUERY,
    PHONE_MAX_SHORT_SIDE_PX,
    readDeviceIsPhone,
    readLayoutPreference,
    resolveLayout,
    useLayoutHold,
    useLayoutMode,
    writeLayoutPreference,
    type LayoutPreference,
} from './layoutMode';

// A controllable matchMedia: one shared state per query, so a test can flip the
// device and fire the change event the way a rotation or a pointer change does.
interface FakeMedia {
    matches: boolean;
    queries: string[];
    listeners: Set<() => void>;
    setMatches: (next: boolean) => void;
}

function installMatchMedia(initial: boolean): FakeMedia {
    const media: FakeMedia = {
        matches: initial,
        queries: [],
        listeners: new Set(),
        setMatches(next) {
            media.matches = next;
            for (const listener of [...media.listeners]) listener();
        },
    };
    window.matchMedia = ((query: string) => {
        media.queries.push(query);
        return {
            get matches() {
                return media.matches;
            },
            media: query,
            addEventListener: (_type: string, listener: () => void) => media.listeners.add(listener),
            removeEventListener: (_type: string, listener: () => void) => media.listeners.delete(listener),
            addListener: (listener: () => void) => media.listeners.add(listener),
            removeListener: (listener: () => void) => media.listeners.delete(listener),
        } as unknown as MediaQueryList;
    }) as typeof window.matchMedia;
    return media;
}

const originalMatchMedia = window.matchMedia;

beforeEach(() => {
    localStorage.clear();
});

afterEach(() => {
    vi.restoreAllMocks();
    // A successful write of 'auto' also drops any preference a refused write kept.
    writeLayoutPreference('auto');
    localStorage.clear();
    window.matchMedia = originalMatchMedia;
});

describe('the stored preference', () => {
    it('reads as auto when nothing is stored', () => {
        expect(readLayoutPreference()).toBe('auto');
    });

    it('round-trips desktop and phone under the coffer.layout key', () => {
        expect(LAYOUT_STORAGE_KEY).toBe('coffer.layout');
        writeLayoutPreference('phone');
        expect(localStorage.getItem(LAYOUT_STORAGE_KEY)).toBe('phone');
        expect(readLayoutPreference()).toBe('phone');
        writeLayoutPreference('desktop');
        expect(localStorage.getItem(LAYOUT_STORAGE_KEY)).toBe('desktop');
        expect(readLayoutPreference()).toBe('desktop');
    });

    it('never writes auto: setting it removes the key', () => {
        writeLayoutPreference('phone');
        writeLayoutPreference('auto');
        expect(localStorage.getItem(LAYOUT_STORAGE_KEY)).toBeNull();
        expect(readLayoutPreference()).toBe('auto');
        const setItem = vi.spyOn(Storage.prototype, 'setItem');
        writeLayoutPreference('auto');
        expect(setItem).not.toHaveBeenCalled();
    });

    it.each(['tablet', 'PHONE', 'Desktop', '', ' phone', 'null', '{}', '1'])(
        'reads the junk value %j as auto',
        (junk) => {
            localStorage.setItem(LAYOUT_STORAGE_KEY, junk);
            expect(readLayoutPreference()).toBe('auto');
        },
    );

    it('coerces anything that is not a stored preference to auto', () => {
        expect(coerceLayoutPreference(null)).toBe('auto');
        expect(coerceLayoutPreference(undefined)).toBe('auto');
        expect(coerceLayoutPreference(7)).toBe('auto');
        expect(coerceLayoutPreference({})).toBe('auto');
        expect(coerceLayoutPreference('phone')).toBe('phone');
        expect(coerceLayoutPreference('desktop')).toBe('desktop');
    });

    it('survives storage that throws on read', () => {
        // Private windows and some embedded webviews throw on ACCESS, not just on write.
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new DOMException('denied', 'SecurityError');
        });
        expect(readLayoutPreference()).toBe('auto');
        const { result } = renderHook(() => useLayoutMode());
        expect(result.current.preference).toBe('auto');
        expect(result.current.layout).toBe('desktop');
    });

    it('still applies for the session when the write is refused', () => {
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new DOMException('quota', 'QuotaExceededError');
        });
        const { result } = renderHook(() => useLayoutMode());
        act(() => result.current.setPreference('phone'));
        expect(result.current.preference).toBe('phone');
        expect(result.current.layout).toBe('phone');
        expect(localStorage.getItem(LAYOUT_STORAGE_KEY)).toBeNull();
    });

    it('lets a refused remove of auto take effect for the session too', () => {
        writeLayoutPreference('phone');
        vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
            throw new DOMException('denied', 'SecurityError');
        });
        const { result } = renderHook(() => useLayoutMode());
        expect(result.current.preference).toBe('phone');
        act(() => result.current.setPreference('auto'));
        expect(result.current.preference).toBe('auto');
    });
});

describe('the device rule', () => {
    it('is a coarse pointer and a short side under 600 CSS px, as one query', () => {
        expect(PHONE_MAX_SHORT_SIDE_PX).toBe(599);
        expect(PHONE_DEVICE_QUERY).toBe(
            '(pointer: coarse) and (max-width: 599px), (pointer: coarse) and (max-height: 599px)',
        );
        const media = installMatchMedia(true);
        renderHook(() => useLayoutMode());
        expect(media.queries.length).toBeGreaterThan(0);
        expect(new Set(media.queries)).toEqual(new Set([PHONE_DEVICE_QUERY]));
    });

    it('reports a phone when the query matches and not when it does not', () => {
        const media = installMatchMedia(true);
        const { result } = renderHook(() => useLayoutMode());
        expect(result.current.deviceIsPhone).toBe(true);
        act(() => media.setMatches(false));
        expect(result.current.deviceIsPhone).toBe(false);
    });

    it('follows a change event, as a rotation or a pointer change fires it', () => {
        const media = installMatchMedia(false);
        const { result } = renderHook(() => useLayoutMode());
        expect(result.current.deviceIsPhone).toBe(false);
        act(() => media.setMatches(true));
        expect(result.current.deviceIsPhone).toBe(true);
    });

    it('stops listening when the hook unmounts', () => {
        const media = installMatchMedia(false);
        const { unmount } = renderHook(() => useLayoutMode());
        expect(media.listeners.size).toBe(1);
        unmount();
        expect(media.listeners.size).toBe(0);
    });

    it('treats a browser without matchMedia as not a phone', () => {
        // @ts-expect-error matchMedia is absent in this scenario
        window.matchMedia = undefined;
        const { result } = renderHook(() => useLayoutMode());
        expect(result.current.deviceIsPhone).toBe(false);
        expect(result.current.layout).toBe('desktop');
    });

    it('treats a matchMedia that throws as not a phone', () => {
        window.matchMedia = (() => {
            throw new Error('unsupported');
        }) as typeof window.matchMedia;
        const { result } = renderHook(() => useLayoutMode());
        expect(result.current.deviceIsPhone).toBe(false);
    });

    it('listens through the deprecated pair where addEventListener is missing', () => {
        const listeners = new Set<() => void>();
        window.matchMedia = (() => ({
            matches: false,
            addListener: (l: () => void) => listeners.add(l),
            removeListener: (l: () => void) => listeners.delete(l),
        })) as unknown as typeof window.matchMedia;
        const { unmount } = renderHook(() => useLayoutMode());
        expect(listeners.size).toBe(1);
        unmount();
        expect(listeners.size).toBe(0);
    });
});

describe('resolveLayout', () => {
    it('forces phone and desktop whatever the device is', () => {
        for (const deviceIsPhone of [true, false]) {
            expect(resolveLayout('phone', deviceIsPhone)).toBe('phone');
            expect(resolveLayout('desktop', deviceIsPhone)).toBe('desktop');
        }
    });

    it('resolves auto to phone on a phone device and to desktop on every other device', () => {
        expect(resolveLayout('auto', true)).toBe('phone');
        expect(resolveLayout('auto', false)).toBe('desktop');
    });
});

// Evaluates PHONE_DEVICE_QUERY against a described screen, so the rule itself is
// tested and not only the fact that it is passed to matchMedia. It understands
// exactly the three features the rule uses; anything else fails the test.
interface Screen {
    pointer: 'coarse' | 'fine';
    width: number;
    height: number;
}

function queryMatches(query: string, screen: Screen): boolean {
    return query.split(',').some((alternative) =>
        alternative.split(' and ').every((clause) => {
            const feature = /^\s*\(([a-z-]+):\s*([a-z]+|[0-9]+)(?:px)?\)\s*$/.exec(clause);
            if (feature === null) throw new Error(`unsupported media clause: ${clause}`);
            const [, name, value] = feature;
            if (name === 'pointer') return screen.pointer === value;
            if (name === 'max-width') return screen.width <= Number(value);
            if (name === 'max-height') return screen.height <= Number(value);
            throw new Error(`unsupported media feature: ${name}`);
        }),
    );
}

function installScreen(screen: Screen): void {
    window.matchMedia = ((query: string) => ({
        matches: queryMatches(query, screen),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
}

describe('the device rule on described screens', () => {
    const screens: Array<[string, boolean, Screen]> = [
        ['a handset held upright', true, { pointer: 'coarse', width: 390, height: 844 }],
        ['a handset held sideways', true, { pointer: 'coarse', width: 844, height: 390 }],
        ['a handset at the widest short side', true, { pointer: 'coarse', width: 599, height: 900 }],
        ['a tablet, whose short side is 600', false, { pointer: 'coarse', width: 600, height: 960 }],
        ['a tablet held sideways', false, { pointer: 'coarse', width: 1024, height: 768 }],
        ['a desktop window narrowed to phone width', false, { pointer: 'fine', width: 400, height: 900 }],
        ['a desktop window squashed to phone height', false, { pointer: 'fine', width: 1400, height: 500 }],
        ['a full desktop window', false, { pointer: 'fine', width: 1440, height: 900 }],
    ];

    it.each(screens)('%s: phone device is %s', (_name, isPhone, screen) => {
        installScreen(screen);
        expect(readDeviceIsPhone()).toBe(isPhone);
    });

    describe.each(screens)('%s', (_name, isPhone, screen) => {
        it.each(['auto', 'desktop', 'phone'] as const)('with the preference %s', (preference) => {
            installScreen(screen);
            writeLayoutPreference(preference);
            const { result } = renderHook(() => useLayoutMode());
            const expected = preference === 'auto' ? (isPhone ? 'phone' : 'desktop') : preference;
            expect(result.current.layout).toBe(expected);
        });
    });
});

describe('useLayoutMode', () => {
    const preferences: LayoutPreference[] = ['auto', 'desktop', 'phone'];

    it.each(preferences.flatMap((p) => [true, false].map((d) => [p, d] as const)))(
        'with preference %s and a phone device of %s, the layout is what resolveLayout says',
        (preference, deviceIsPhone) => {
            installMatchMedia(deviceIsPhone);
            writeLayoutPreference(preference);
            const { result } = renderHook(() => useLayoutMode());
            expect(result.current.preference).toBe(preference);
            expect(result.current.deviceIsPhone).toBe(deviceIsPhone);
            expect(result.current.layout).toBe(resolveLayout(preference, deviceIsPhone));
        },
    );

    it('starts from what is stored', () => {
        localStorage.setItem(LAYOUT_STORAGE_KEY, 'phone');
        const { result } = renderHook(() => useLayoutMode());
        expect(result.current.preference).toBe('phone');
        expect(result.current.layout).toBe('phone');
    });

    it('setPreference stores the choice and re-renders with it', () => {
        const { result } = renderHook(() => useLayoutMode());
        expect(result.current.layout).toBe('desktop');
        act(() => result.current.setPreference('phone'));
        expect(result.current.preference).toBe('phone');
        expect(result.current.layout).toBe('phone');
        expect(localStorage.getItem(LAYOUT_STORAGE_KEY)).toBe('phone');
        act(() => result.current.setPreference('auto'));
        expect(result.current.preference).toBe('auto');
        expect(localStorage.getItem(LAYOUT_STORAGE_KEY)).toBeNull();
    });

    it('keeps two mounted hooks in step within one tab', () => {
        const first = renderHook(() => useLayoutMode());
        const second = renderHook(() => useLayoutMode());
        act(() => first.result.current.setPreference('phone'));
        expect(second.result.current.preference).toBe('phone');
        expect(second.result.current.layout).toBe('phone');
        act(() => second.result.current.setPreference('desktop'));
        expect(first.result.current.preference).toBe('desktop');
    });

    it('follows another tab through the storage event', () => {
        const { result } = renderHook(() => useLayoutMode());
        act(() => {
            localStorage.setItem(LAYOUT_STORAGE_KEY, 'phone');
            window.dispatchEvent(new StorageEvent('storage', { key: LAYOUT_STORAGE_KEY, newValue: 'phone' }));
        });
        expect(result.current.preference).toBe('phone');
        act(() => {
            localStorage.removeItem(LAYOUT_STORAGE_KEY);
            window.dispatchEvent(new StorageEvent('storage', { key: LAYOUT_STORAGE_KEY, newValue: null }));
        });
        expect(result.current.preference).toBe('auto');
    });

    it('follows another tab clearing all of storage, and ignores other keys', () => {
        writeLayoutPreference('phone');
        const { result } = renderHook(() => useLayoutMode());
        expect(result.current.preference).toBe('phone');
        localStorage.setItem('coffer.theme', 'dark');
        act(() => {
            window.dispatchEvent(new StorageEvent('storage', { key: 'coffer.theme', newValue: 'dark' }));
        });
        expect(result.current.preference).toBe('phone');
        act(() => {
            localStorage.clear();
            window.dispatchEvent(new StorageEvent('storage', { key: null }));
        });
        expect(result.current.preference).toBe('auto');
    });

    it('stops listening to storage when the hook unmounts', () => {
        const removed = vi.spyOn(window, 'removeEventListener');
        const { unmount } = renderHook(() => useLayoutMode());
        unmount();
        expect(removed).toHaveBeenCalledWith('storage', expect.any(Function));
    });
});

describe('holding the layout', () => {
    it('keeps the device as it was while held, and applies the change when the last hold is released', () => {
        const media = installMatchMedia(true);
        const { result } = renderHook(() => useLayoutMode());
        expect(result.current.layout).toBe('phone');

        let releaseFirst!: () => void;
        let releaseSecond!: () => void;
        act(() => { releaseFirst = holdLayout(); });
        act(() => { releaseSecond = holdLayout(); });
        act(() => media.setMatches(false));
        expect(result.current.deviceIsPhone).toBe(true);
        expect(result.current.layout).toBe('phone');

        act(() => releaseFirst());
        expect(result.current.layout).toBe('phone');
        // A release called twice gives back one hold only.
        act(() => releaseFirst());
        expect(result.current.layout).toBe('phone');

        act(() => releaseSecond());
        expect(result.current.deviceIsPhone).toBe(false);
        expect(result.current.layout).toBe('desktop');
    });

    it('does not hold the stored preference: a person who picks a layout gets it at once', () => {
        installMatchMedia(true);
        const { result } = renderHook(() => useLayoutMode());
        let release!: () => void;
        act(() => { release = holdLayout(); });
        act(() => result.current.setPreference('desktop'));
        expect(result.current.layout).toBe('desktop');
        act(() => release());
    });

    it('useLayoutHold holds while active and releases on unmount', () => {
        const media = installMatchMedia(true);
        const mode = renderHook(() => useLayoutMode());
        const hold = renderHook(({ active }) => useLayoutHold(active), { initialProps: { active: true } });
        act(() => media.setMatches(false));
        expect(mode.result.current.layout).toBe('phone');

        hold.rerender({ active: false });
        expect(mode.result.current.layout).toBe('desktop');

        act(() => media.setMatches(true));
        hold.rerender({ active: true });
        act(() => media.setMatches(false));
        expect(mode.result.current.layout).toBe('phone');
        hold.unmount();
        expect(mode.result.current.layout).toBe('desktop');
    });
});
