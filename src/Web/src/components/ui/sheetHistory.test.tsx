import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { Modal } from './Modal';
import { dropStaleSheetEntry, sheetEntriesOpen } from './sheetHistory';
import { pressBack } from './sheetHistoryTestKit';

/**
 * Back closes the top sheet and nothing else: each open sheet has one state-only history
 * entry, and a sheet closed another way gives its entry back. Run on the browser's own
 * history (jsdom's), the one the sheets push to.
 */

const depth = () => (window.history.state as { __cofferSheet?: number } | null)?.__cofferSheet ?? 0;

/** Waits until the history has no sheet entry left. */
const settledAtPage = () => waitFor(() => expect(depth()).toBe(0));

function Sheet({ name, onClose, refuseBack = false, children }: {
    name: string;
    onClose: () => void;
    refuseBack?: boolean;
    children?: React.ReactNode;
}) {
    return (
        <Modal open placement="sheet" onClose={onClose} ariaLabel={name} backRefused={refuseBack}>
            <p>{name} body</p>
            <button type="button" onClick={onClose}>Close {name}</button>
            {children}
        </Modal>
    );
}

/** A page with a sheet that can open a second, as the editor opens a picker. */
function Page({ refuseBack = false }: { refuseBack?: boolean }) {
    const [first, setFirst] = useState(false);
    const [second, setSecond] = useState(false);
    return (
        <main>
            <button type="button" onClick={() => setFirst(true)}>Open first</button>
            {first ? (
                <Sheet name="First" onClose={() => setFirst(false)} refuseBack={refuseBack}>
                    <button type="button" onClick={() => setSecond(true)}>Open second</button>
                    {second ? <Sheet name="Second" onClose={() => setSecond(false)} /> : null}
                </Sheet>
            ) : null}
        </main>
    );
}

afterEach(async () => {
    // Every test leaves the history as it found it: the sheets are unmounted by cleanup,
    // and what they gave back arrives a moment later.
    await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
    });
});

describe('a sheet\'s history entry', () => {
    it('is one entry carrying state only: the address does not change', async () => {
        const before = window.location.href;
        const length = window.history.length;
        render(<Page />);

        await userEvent.click(screen.getByRole('button', { name: 'Open first' }));

        await waitFor(() => expect(depth()).toBe(1));
        expect(window.history.length).toBe(length + 1);
        expect(window.location.href).toBe(before);
    });

    it('is given back when the sheet closes by its own Close, with no entry left over', async () => {
        render(<Page />);
        await userEvent.click(screen.getByRole('button', { name: 'Open first' }));
        await waitFor(() => expect(depth()).toBe(1));

        await userEvent.click(screen.getByRole('button', { name: 'Close First' }));

        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        await settledAtPage();
    });

    it('is given back when the sheet closes on Escape', async () => {
        render(<Page />);
        await userEvent.click(screen.getByRole('button', { name: 'Open first' }));
        await waitFor(() => expect(depth()).toBe(1));

        await userEvent.keyboard('{Escape}');

        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        await settledAtPage();
    });
});

describe('Back', () => {
    it('closes the only sheet and stays on the page', async () => {
        render(<Page />);
        await userEvent.click(screen.getByRole('button', { name: 'Open first' }));
        await waitFor(() => expect(depth()).toBe(1));

        act(() => window.history.back());

        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(screen.getByRole('button', { name: 'Open first' })).toBeInTheDocument();
        await settledAtPage();
    });

    it('closes only the top sheet when two are open, then the next on a second Back', async () => {
        render(<Page />);
        await userEvent.click(screen.getByRole('button', { name: 'Open first' }));
        await userEvent.click(screen.getByRole('button', { name: 'Open second' }));
        await waitFor(() => expect(depth()).toBe(2));

        act(() => window.history.back());

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Second' })).not.toBeInTheDocument());
        expect(screen.getByRole('dialog', { name: 'First' })).toBeInTheDocument();
        await waitFor(() => expect(depth()).toBe(1));

        act(() => window.history.back());

        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        await settledAtPage();
    });

    it('after the top sheet closes by its Close, the sheet under it is still the next Back\'s', async () => {
        render(<Page />);
        await userEvent.click(screen.getByRole('button', { name: 'Open first' }));
        await userEvent.click(screen.getByRole('button', { name: 'Open second' }));
        await waitFor(() => expect(depth()).toBe(2));

        await userEvent.click(screen.getByRole('button', { name: 'Close Second' }));
        await waitFor(() => expect(depth()).toBe(1));
        expect(screen.getByRole('dialog', { name: 'First' })).toBeInTheDocument();

        act(() => window.history.back());

        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        await settledAtPage();
    });

    it('leaves a sheet open while a request holds it, and the entry stays for the next Back', async () => {
        render(<Page refuseBack />);
        await userEvent.click(screen.getByRole('button', { name: 'Open first' }));
        await waitFor(() => expect(depth()).toBe(1));

        await pressBack();

        // The Back has been handled, and the sheet's entry is back under it.
        await waitFor(() => expect(depth()).toBe(1));
        expect(screen.getByRole('dialog', { name: 'First' })).toBeInTheDocument();
    });

    it('closes the held sheet on the next Back once the request is done', async () => {
        const { rerender } = render(<Page refuseBack />);
        await userEvent.click(screen.getByRole('button', { name: 'Open first' }));
        await waitFor(() => expect(depth()).toBe(1));
        await pressBack();
        await waitFor(() => expect(depth()).toBe(1));

        rerender(<Page />);
        await pressBack();

        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        await settledAtPage();
    });
});

describe('the page after a reload', () => {
    it('shows no sheet, and gives back the entry the sheet left behind', async () => {
        window.history.pushState({ __cofferSheet: 1 }, '');
        render(<Page />);
        // The page is up, and shows no sheet.
        expect(screen.getByRole('button', { name: 'Open first' })).toBeInTheDocument();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

        act(() => dropStaleSheetEntry());

        await settledAtPage();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
});

describe('a sheet that closes because the page moved on', () => {
    it('does not take the page\'s new entry back with it', async () => {
        const { unmount } = render(<Page />);
        await userEvent.click(screen.getByRole('button', { name: 'Open first' }));
        await waitFor(() => expect(depth()).toBe(1));

        // The page navigates on (a router push: a fresh entry, no sheet marker), then the sheet unmounts.
        window.history.pushState({}, '', '/elsewhere');
        unmount();
        await act(async () => {
            await new Promise((r) => setTimeout(r, 20));
        });

        expect(window.location.pathname).toBe('/elsewhere');
        window.history.pushState({}, '', '/');
    });
});

describe('sheetEntriesOpen', () => {
    it('reads the depth of the open sheets: 0 on the page, 1 and 2 with one and two sheets open', async () => {
        render(<Page />);
        // Anchor: the page is drawn and no sheet is open.
        expect(screen.getByRole('button', { name: 'Open first' })).toBeInTheDocument();
        expect(sheetEntriesOpen()).toBe(0);

        await userEvent.click(screen.getByRole('button', { name: 'Open first' }));
        await waitFor(() => expect(sheetEntriesOpen()).toBe(1));
        await userEvent.click(screen.getByRole('button', { name: 'Open second' }));
        await waitFor(() => expect(sheetEntriesOpen()).toBe(2));
        expect(sheetEntriesOpen()).toBe(depth());

        await userEvent.click(screen.getByRole('button', { name: 'Close Second' }));
        await userEvent.click(screen.getByRole('button', { name: 'Close First' }));
        await settledAtPage();
        expect(sheetEntriesOpen()).toBe(0);
    });
});
