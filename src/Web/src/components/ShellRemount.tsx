import { Fragment, useCallback, useState, type ReactNode } from 'react';

import { ShellRemountContext } from '@/lib/shellRemount';

/**
 * Mounts its children afresh when a flow inside asks (`useRemountShell`): every
 * component under it, and every read they hold, starts over. AuthedOutlet wraps the
 * signed-in shell in it; lib/shellRemount.ts says why a flow asks.
 */
export function ShellRemount({ children }: { children: ReactNode }) {
    const [generation, setGeneration] = useState(0);
    const remount = useCallback(() => setGeneration((g) => g + 1), []);
    return (
        <ShellRemountContext.Provider value={remount}>
            <Fragment key={generation}>{children}</Fragment>
        </ShellRemountContext.Provider>
    );
}
