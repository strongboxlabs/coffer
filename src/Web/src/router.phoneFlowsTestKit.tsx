import { act, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { afterEach, beforeEach, vi } from 'vitest';

import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { LAYOUT_STORAGE_KEY, writeLayoutPreference } from '@/lib/layoutMode';
import { installScreen, type Screen } from '@/lib/layoutModeTestKit';
import { createAppRouter } from '@/router';

// What the real-router flow tests share (router.phoneFlows*.test.tsx): the app's own route tree
// (`createAppRouter`), the browser's own history, a described screen, and the reads the signed-in
// shell makes answered at `fetch`. A flow starts at an address and does what a reader does there;
// the same flow runs on a handset and on a desktop window, so the desktop drawing is proved
// unchanged while the phone's is proved to be reached. Every name is synthetic.

export const READER = { id: 'user-1', username: 'user-a', displayName: 'User A', isAdmin: false };
export const ADMIN = { ...READER, isAdmin: true };

export const SYSTEM_VERSION = {
    api: { version: '1.0.0', build: 42, commit: 'abc1234', commitDate: '2026-06-23' },
    db: { schemaVersion: 139, script: '139_global_scheduled_jobs.sql' },
};

/**
 * What every flow needs: a fresh storage, a window that scrolls, the layout preference put back
 * to Automatic and the browser's `matchMedia` given back, and a moment at the end for a closed
 * sheet to give its history entry back. A test file calls this once at its top.
 */
export function installFlowsHarness(): void {
    const originalMatchMedia = window.matchMedia;
    beforeEach(() => {
        window.scrollTo = vi.fn();
        Element.prototype.scrollIntoView = vi.fn();
        window.localStorage.clear();
        window.sessionStorage.clear();
    });
    afterEach(async () => {
        writeLayoutPreference('auto');
        window.localStorage.removeItem(LAYOUT_STORAGE_KEY);
        window.matchMedia = originalMatchMedia;
        vi.restoreAllMocks();
        // A closed sheet gives its history entry back a moment later.
        await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 30)); });
        vi.unstubAllGlobals();
        window.history.replaceState(null, '', '/');
    });
}

export interface Shell {
    /** Who is signed in. */
    who?: typeof READER | typeof ADMIN;
}

/**
 * The reads the signed-in shell makes, whichever page is drawn: who is signed in, the ledger lists
 * and what each page of the rail reads. Registered FIRST, so a flow's own answer (the last one
 * registered wins) overrides it.
 */
export function serveShell(stub: FetchStub, { who = READER }: Shell = {}): FetchStub {
    return stub
        .on('GET', /^\/api\/auth\/me$/, () => who)
        .on('GET', /^\/api\/ledgers\/attention$/, [])
        .on('GET', /\/accounts$/, [])
        .on('GET', /\/accounts\/balances$/, [])
        .on('GET', /\/account-folders$/, [])
        .on('GET', /\/feed-connections$/, [])
        .on('GET', /\/reports\/pins$/, [])
        .on('GET', /\/notifications\/events$/, [])
        .on('GET', /\/notifications\/outstanding$/, [])
        .on('GET', /^\/api\/admin\/notifications\/attention$/, { worst: null, subjects: [], upgradeVersion: null })
        .on('GET', /^\/api\/meta\/version$/, SYSTEM_VERSION);
}

/** A fresh stub with the shell on it. */
export function freshShell(shell: Shell = {}): FetchStub {
    return serveShell(stubFetch(), shell);
}

/**
 * The app at `url` on `device`, drawn by its own router over the browser's history, with the
 * signed-in reader's own query client. Returns the router (its location and history), a `user`
 * and `setScreen` (a window change, as a rotation or a fold is).
 */
export function renderApp(url: string, device: Screen, state: unknown = null) {
    const setScreen = installScreen(device);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    window.history.replaceState(state, '', url);
    const router = createAppRouter(queryClient);
    const rendered = render(
        <QueryClientProvider client={queryClient}>
            <RouterProvider router={router} />
        </QueryClientProvider>,
    );
    return { ...rendered, router, queryClient, setScreen, user: userEvent.setup() };
}

/** The address the router is at now, as `/system?tab=about`. */
export function here(router: { state: { location: { pathname: string; searchStr: string } } }): string {
    return `${router.state.location.pathname}${router.state.location.searchStr}`;
}
