import { useEffect } from 'react';
import { Outlet } from '@tanstack/react-router';

import { AuthedSidebar } from '@/components/AuthedSidebar';
import { HideableRail, ShellChrome } from '@/components/ShellChrome';
import { ShellRemount } from '@/components/ShellRemount';
import { dropStaleSheetEntry } from '@/components/ui/sheetHistory';
import { SidebarLayout } from '@/components/ui/SidebarLayout';

// React components that the router wires up. Only components are
// exported from this file so react-refresh / HMR boundaries stay
// clean; the router-tree factory lives in src/router.ts.

/**
 * Root layout — every route renders inside this shell.
 *
 * It mounts once per page load, with no sheet open, so it is where an entry left by a sheet
 * that was open at a reload is given back, whichever route the page reloaded to
 * (components/ui/sheetHistory.ts). The side insets keep the page clear of the notch and
 * rounded corners a device has when it is turned (`viewport-fit=cover`); they are 0 where
 * there is none.
 */
export function RootLayout() {
    useEffect(dropStaleSheetEntry, []);
    return (
        <div className="min-h-dvh bg-surface-muted pl-safe pr-safe text-text font-sans">
            <Outlet />
        </div>
    );
}

/**
 * Outlet wrapper for the authed subtree. The auth check itself is in
 * the route's `beforeLoad`; this component renders the persistent
 * sidebar shell (brand + ledger picker + grouped account nav + user
 * card) per ADR-0021. Each authed route's component renders the
 * `MainArea` (`TopBar` + `MainPane`) for its surface.
 *
 * The shell mounts afresh when a flow inside asks (ShellRemount): leaving a ledger
 * clears the cache once the app has landed, and the rail and the page then read anew
 * what they show (useLeaveLedger).
 */
export function AuthedOutlet() {
    return (
        <ShellRemount>
            <ShellChrome>
                <SidebarLayout>
                    <HideableRail>
                        <AuthedSidebar />
                    </HideableRail>
                    <Outlet />
                </SidebarLayout>
            </ShellChrome>
        </ShellRemount>
    );
}
