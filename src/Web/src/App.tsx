import { Outlet } from '@tanstack/react-router';

import { AuthedSidebar } from '@/components/AuthedSidebar';
import { ShellRemount } from '@/components/ShellRemount';
import { SidebarLayout } from '@/components/ui/SidebarLayout';

// React components that the router wires up. Only components are
// exported from this file so react-refresh / HMR boundaries stay
// clean; the router-tree factory lives in src/router.ts.

/** Root layout — every route renders inside this shell. */
export function RootLayout() {
    return (
        <div className="min-h-dvh bg-surface-muted text-text font-sans">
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
            <SidebarLayout>
                <AuthedSidebar />
                <Outlet />
            </SidebarLayout>
        </ShellRemount>
    );
}
