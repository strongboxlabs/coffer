import { createContext, useContext } from 'react';

/**
 * Mounts the signed-in shell afresh (AuthedOutlet, through ShellRemount): the rail and
 * the page, so every read on them is a new one.
 *
 * WHY IT EXISTS. `queryClient.clear()` drops every query in the cache, but a component
 * already on screen is not told: it keeps the query it had, draws what that held, and
 * reads nothing again until it renders for some other reason. A flow that clears the
 * cache while the page it shows stays on screen (useLeaveLedger) mounts the shell afresh
 * beside the clear, so everything on screen reads what it shows from the server.
 *
 * Null outside the shell. A flow that needs it says so when it runs (useLeaveLedger).
 */
export const ShellRemountContext = createContext<(() => void) | null>(null);

/** The shell's remount, or null outside it. */
export function useRemountShell(): (() => void) | null {
    return useContext(ShellRemountContext);
}
