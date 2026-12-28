import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { TOAST_TIMEOUT_MS, ToastContext, type ToastApi } from './toastContext';

// Toast — a short notice that goes away by itself, for a screen with no room for an
// inline line (the phone's: a refused bulk action says why, an accepted row says what
// it did).
//
// One at a time. A new message replaces the one on screen rather than stacking under
// it, and starts its own time. It goes on the next press anywhere (the reader has
// moved on: that press still reaches what it was aimed at, as the toast takes none),
// or after TOAST_TIMEOUT_MS. role="alert" announces it as it appears; a replacement
// is a new element, so it is announced too.
//
// It carries words and nothing else: no action, no close button. Anything the reader
// must act on belongs in a dialog or a line of the page.

// The hook, the delay and the context live in toastContext.ts, so this file exports only the
// component (fast refresh).

interface Shown {
    /** Distinguishes two notices with the same words. */
    id: number;
    message: string;
}

/** Holds the one notice on screen and draws it over the app. */
export function ToastProvider({ children }: { children: ReactNode }) {
    const [shown, setShown] = useState<Shown | null>(null);
    const lastId = useRef(0);

    const show = useCallback((message: string) => {
        lastId.current += 1;
        setShown({ id: lastId.current, message });
    }, []);
    const dismiss = useCallback(() => setShown(null), []);

    // The press and the clock are read per notice: a replacement starts both over. A
    // press that raised the notice has already gone by when it is on screen, so it
    // does not take its own notice down.
    useEffect(() => {
        if (shown === null) return;
        const timer = setTimeout(dismiss, TOAST_TIMEOUT_MS);
        document.addEventListener('pointerdown', dismiss, true);
        return () => {
            clearTimeout(timer);
            document.removeEventListener('pointerdown', dismiss, true);
        };
    }, [shown, dismiss]);

    const api = useMemo<ToastApi>(() => ({ show, dismiss }), [show, dismiss]);
    return (
        <ToastContext.Provider value={api}>
            {children}
            {shown === null ? null : (
                <div className="pointer-events-none fixed inset-x-0 bottom-fixed-116px z-60 flex justify-center px-4">
                    <div
                        key={shown.id}
                        role="alert"
                        className="max-w-sm rounded-lg border border-border bg-surface px-4 py-3 text-sm text-text shadow-xl"
                    >
                        {shown.message}
                    </div>
                </div>
            )}
        </ToastContext.Provider>
    );
}
