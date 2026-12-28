import { useCallback, useMemo, useState, type ReactNode } from 'react';

import { RailHiddenContext, ShellChromeContext, useRailHidden } from '@/lib/shellChrome';

/**
 * Holds what pages have asked of the shell's chrome (lib/shellChrome.ts). AuthedOutlet
 * wraps the signed-in shell in it, inside ShellRemount, so a remount starts the count over
 * with the pages that ask again.
 */
export function ShellChrome({ children }: { children: ReactNode }) {
    const [hiders, setHiders] = useState(0);
    const hideRail = useCallback(() => {
        setHiders((n) => n + 1);
        let taken = false;
        return () => {
            if (taken) return;
            taken = true;
            setHiders((n) => n - 1);
        };
    }, []);
    const chrome = useMemo(() => ({ hideRail }), [hideRail]);
    return (
        <ShellChromeContext.Provider value={chrome}>
            <RailHiddenContext.Provider value={hiders > 0}>{children}</RailHiddenContext.Provider>
        </ShellChromeContext.Provider>
    );
}

/** The rail's place in the shell: its children, unless a page has asked for the rail to go. */
export function HideableRail({ children }: { children: ReactNode }) {
    return useRailHidden() ? null : <>{children}</>;
}
