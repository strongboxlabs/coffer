import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
    Outlet,
    createBrowserHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
} from '@tanstack/react-router';

import { Modal } from '@/components/ui/Modal';

import { DesktopOnlyNote } from './DesktopOnlyNote';
import { renderPage } from './pagePiecesTestKit';

// The desk-only note (ADR-0135 D6): one 13px sentence in its own element and a 44px link to the
// Layout choice in System, which leaves any open sheet cleanly. Every sentence is synthetic.

const SENTENCE = 'Import a Synthetic export on the desktop layout.';
const LINK = 'Change the layout in System, Appearance →';

describe('DesktopOnlyNote', () => {
    it('prints the sentence at 13px in an element of its own, then a 44px link to the Layout choice', async () => {
        await renderPage(<DesktopOnlyNote sentence={SENTENCE} />);

        const sentence = await screen.findByText(SENTENCE);
        expect(sentence.tagName).toBe('P');
        expect(sentence).toHaveClass('text-[0.8125rem]');
        const link = screen.getByRole('link', { name: LINK });
        expect(link).toHaveAttribute('href', '/system?tab=appearance');
        expect(link).toHaveClass('min-h-control-44px', 'text-accent', '-ml-1');
        expect(sentence).not.toContainElement(link);
    });

    it('draws the sentence alone, with no anchor and no address, when link is false', async () => {
        await renderPage(<DesktopOnlyNote sentence={SENTENCE} link={false} />);

        expect(await screen.findByText(SENTENCE)).toBeInTheDocument();
        expect(screen.queryByRole('link')).toBeNull();
        expect(document.querySelector('a')).toBeNull();
        expect(document.querySelector('[href]')).toBeNull();
    });

    it('draws the same thing with link left out as with link set to true', async () => {
        const first = await renderPage(<DesktopOnlyNote sentence={SENTENCE} />);
        await screen.findByText(SENTENCE);
        const bare = first.container.innerHTML;
        first.unmount();

        const second = await renderPage(<DesktopOnlyNote sentence={SENTENCE} link />);
        await screen.findByText(SENTENCE);

        expect(second.container.innerHTML).toBe(bare);
    });
});

// Run on the browser's own history, the one the sheets push to, as GoToSheet.history.test does.

function Page() {
    const [open, setOpen] = useState(false);
    return (
        <main>
            <h1>Source page</h1>
            <button type="button" onClick={() => setOpen(true)}>Open sheet</button>
            {open ? (
                <Modal open placement="sheet" onClose={() => setOpen(false)} ariaLabel="Note sheet">
                    <DesktopOnlyNote sentence={SENTENCE} />
                </Modal>
            ) : null}
        </main>
    );
}

function mountOnBrowserHistory() {
    window.history.replaceState(null, '', '/here');
    const root = createRootRoute({ component: Outlet });
    const router = createRouter({
        routeTree: root.addChildren([
            createRoute({ getParentRoute: () => root, path: '/here', component: Page }),
            createRoute({ getParentRoute: () => root, path: '/system', component: () => <h1>System page</h1> }),
        ]),
        history: createBrowserHistory(),
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    render(<RouterProvider router={router as any} />);
    return router;
}

const settle = () => act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 150)); });

describe('DesktopOnlyNote inside a sheet', () => {
    beforeEach(() => {
        sessionStorage.clear();
        window.scrollTo = vi.fn();
    });

    afterEach(async () => {
        cleanup();
        await settle();
    });

    it('leaves through the sheet\'s history entry: one Back returns to the page the sheet was opened on', async () => {
        const router = mountOnBrowserHistory();
        const user = userEvent.setup();
        await user.click(await screen.findByRole('button', { name: 'Open sheet' }));
        await user.click(await screen.findByRole('link', { name: LINK }));

        expect(await screen.findByRole('heading', { name: 'System page' })).toBeInTheDocument();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await settle();
        expect(router.state.location.pathname).toBe('/system');
        expect(router.state.location.search).toEqual({ tab: 'appearance' });

        let pops = 0;
        const count = () => { pops += 1; };
        window.addEventListener('popstate', count);
        await act(async () => {
            window.history.back();
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
        });
        await settle();
        window.removeEventListener('popstate', count);

        expect(pops).toBe(1);
        expect(await screen.findByRole('heading', { name: 'Source page' })).toBeInTheDocument();
    });
});
