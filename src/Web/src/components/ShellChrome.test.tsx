import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
    Outlet,
    RouterProvider,
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
} from '@tanstack/react-router';

import { HideableRail, ShellChrome } from '@/components/ShellChrome';
import { ShellRemount } from '@/components/ShellRemount';
import { useHideRail } from '@/lib/shellChrome';
import { useRemountShell } from '@/lib/shellRemount';

// The rail's hidden flag (lib/shellChrome.ts): a page that asks hides the rail while it is
// mounted; the desktop pages never ask, and the rail is as it was.

function Shell({ children }: { children: React.ReactNode }) {
    return (
        <ShellChrome>
            <HideableRail><nav aria-label="Rail">rail</nav></HideableRail>
            {children}
        </ShellChrome>
    );
}

function Hider({ label }: { label: string }) {
    useHideRail();
    return <main>{label}</main>;
}

const rail = () => screen.queryByRole('navigation', { name: 'Rail' });

describe('useHideRail', () => {
    it('leaves the rail alone when no page asks', () => {
        render(<Shell><main>desktop page</main></Shell>);
        expect(screen.getByText('desktop page')).toBeInTheDocument();
        expect(rail()).toBeInTheDocument();
    });

    it('hides the rail while the page is mounted and restores it on unmount', () => {
        function Host() {
            const [open, setOpen] = useState(true);
            return (
                <Shell>
                    <button type="button" onClick={() => setOpen(false)}>Leave</button>
                    {open ? <Hider label="phone page" /> : null}
                </Shell>
            );
        }
        render(<Host />);
        expect(screen.getByText('phone page')).toBeInTheDocument();
        expect(rail()).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'Leave' }));
        expect(screen.queryByText('phone page')).toBeNull();
        expect(rail()).toBeInTheDocument();
    });

    it('keeps the rail hidden until the last of two callers has gone', () => {
        function Host() {
            const [first, setFirst] = useState(true);
            const [second, setSecond] = useState(true);
            return (
                <Shell>
                    <button type="button" onClick={() => setFirst(false)}>Drop first</button>
                    <button type="button" onClick={() => setSecond(false)}>Drop second</button>
                    {first ? <Hider label="first" /> : null}
                    {second ? <Hider label="second" /> : null}
                </Shell>
            );
        }
        render(<Host />);
        expect(rail()).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'Drop first' }));
        expect(screen.queryByText('first')).toBeNull();
        expect(screen.getByText('second')).toBeInTheDocument();
        expect(rail()).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'Drop second' }));
        expect(screen.queryByText('second')).toBeNull();
        expect(rail()).toBeInTheDocument();
    });

    it('does nothing outside the shell', () => {
        render(<Hider label="loose page" />);
        expect(screen.getByText('loose page')).toBeInTheDocument();
    });

    it('stays hidden across a re-render of the page that asked', () => {
        function Host() {
            const [n, setN] = useState(0);
            return (
                <Shell>
                    <button type="button" onClick={() => setN(n + 1)}>Again</button>
                    <Hider label={`render ${n}`} />
                </Shell>
            );
        }
        render(<Host />);
        fireEvent.click(screen.getByRole('button', { name: 'Again' }));
        expect(screen.getByText('render 1')).toBeInTheDocument();
        expect(rail()).toBeNull();
    });

    it('asks again after the shell is mounted afresh', () => {
        function Remount() {
            const remount = useRemountShell();
            return <button type="button" onClick={() => remount?.()}>Remount</button>;
        }
        render(
            <ShellRemount>
                <Shell>
                    <Remount />
                    <Hider label="phone page" />
                </Shell>
            </ShellRemount>,
        );
        expect(rail()).toBeNull();
        act(() => {
            fireEvent.click(screen.getByRole('button', { name: 'Remount' }));
        });
        expect(screen.getByText('phone page')).toBeInTheDocument();
        expect(rail()).toBeNull();
    });
});

describe('useHideRail through the router', () => {
    it('shows the rail again after a move from a page that hides it to one that does not', async () => {
        const root = createRootRoute({
            component: () => (
                <Shell>
                    <button type="button" onClick={() => router.history.push('/')}>Desktop</button>
                    <button type="button" onClick={() => router.history.push('/phone')}>Phone</button>
                    <Outlet />
                </Shell>
            ),
        });
        const router = createRouter({
            routeTree: root.addChildren([
                createRoute({ getParentRoute: () => root, path: '/', component: () => <main>desktop page</main> }),
                createRoute({ getParentRoute: () => root, path: '/phone', component: () => <Hider label="phone page" /> }),
            ]),
            history: createMemoryHistory({ initialEntries: ['/phone'] }),
        });
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        render(<RouterProvider router={router as any} />);
        await waitFor(() => expect(screen.getByText('phone page')).toBeInTheDocument());
        expect(rail()).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'Desktop' }));
        await waitFor(() => expect(screen.getByText('desktop page')).toBeInTheDocument());
        expect(rail()).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Phone' }));
        await waitFor(() => expect(screen.getByText('phone page')).toBeInTheDocument());
        expect(rail()).toBeNull();
    });
});
