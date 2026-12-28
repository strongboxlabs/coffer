import { useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { pressBack } from '@/components/ui/sheetHistoryTestKit';
import { useLayoutMode } from '@/lib/layoutMode';
import { HANDSET, TABLET, installScreen } from '@/lib/layoutModeTestKit';

import { OnceShownSecretSheet } from './OnceShownSecretSheet';

// The once-shown sheet (ADR-0135, once-shown sheets): full height, no way out but its one docked
// button, the layout held while it is up. The secret is synthetic.

const SECRET = 'tok_AAAABBBBCCCCDDDDEEEEFFFF';

const depth = () => (window.history.state as { __cofferSheet?: number } | null)?.__cofferSheet ?? 0;

function Probe() {
    return <p data-testid="layout">{useLayoutMode().layout}</p>;
}

function Host({
    onDone,
    doneDisabled,
    openerLeaves = false,
}: {
    onDone?: () => void;
    doneDisabled?: boolean;
    openerLeaves?: boolean;
}) {
    const [open, setOpen] = useState(false);
    const [openerShown, setOpenerShown] = useState(true);
    const fallback = useRef<HTMLButtonElement | null>(null);
    return (
        <main>
            <Probe />
            {openerShown ? <button type="button" onClick={() => setOpen(true)}>Show token</button> : null}
            <button type="button" ref={fallback}>Fallback target</button>
            {open ? (
                <OnceShownSecretSheet
                    title="Copy your token now"
                    doneLabel="Done"
                    doneDisabled={doneDisabled}
                    fallbackFocusRef={fallback}
                    onDone={() => {
                        onDone?.();
                        setOpen(false);
                        if (openerLeaves) setOpenerShown(false);
                    }}
                >
                    <p>{SECRET}</p>
                </OnceShownSecretSheet>
            ) : null}
        </main>
    );
}

async function openSheet() {
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Show token' }));
    const sheet = await screen.findByRole('dialog', { name: 'Copy your token now' });
    return { user, sheet };
}

const originalMatchMedia = window.matchMedia;

afterEach(async () => {
    window.matchMedia = originalMatchMedia;
    // Each test leaves the history as it found it: what a closed sheet gave back arrives a moment later.
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
});

describe('OnceShownSecretSheet', () => {
    it('shows the title, the secret and one full-width docked button, and draws no Close', async () => {
        render(<Host />);
        const { sheet } = await openSheet();

        expect(within(sheet).getByRole('heading', { level: 2, name: 'Copy your token now' })).toBeInTheDocument();
        expect(within(sheet).getByText(SECRET)).toBeInTheDocument();
        const buttons = within(sheet).getAllByRole('button');
        expect(buttons.map((b) => b.textContent)).toEqual(['Done']);
        expect(buttons[0]).toHaveClass('h-control-48px', 'flex-1');
        expect(within(sheet).queryByRole('button', { name: 'Close' })).toBeNull();
        // Full height, as a sheet that holds a secret is, and no grab bar to suggest a swipe closes it.
        expect(sheet).toHaveClass('h-full');
        expect(sheet.querySelector('.rounded-full.h-fixed-6px')).toBeNull();
    });

    it('opens on its header, not on the button, so a stray Enter cannot finish it', async () => {
        render(<Host />);
        const { sheet } = await openSheet();

        expect(within(sheet).getByRole('heading').parentElement).toHaveFocus();
        expect(within(sheet).getByRole('button', { name: 'Done' })).not.toHaveFocus();
    });

    it('ignores a tap on the backdrop', async () => {
        const onDone = vi.fn();
        render(<Host onDone={onDone} />);
        const { user, sheet } = await openSheet();

        await user.click(sheet.parentElement!.parentElement!);

        expect(screen.getByRole('dialog', { name: 'Copy your token now' })).toBeInTheDocument();
        expect(onDone).not.toHaveBeenCalled();
    });

    it('ignores Escape, from the header and from outside the panel', async () => {
        const onDone = vi.fn();
        render(<Host onDone={onDone} />);
        const { user } = await openSheet();

        await user.keyboard('{Escape}');
        act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });

        expect(screen.getByRole('dialog', { name: 'Copy your token now' })).toBeInTheDocument();
        expect(onDone).not.toHaveBeenCalled();
        // The panel does not take the key to close itself: a dismissing Escape is default-prevented.
        const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
        act(() => { screen.getByRole('heading', { name: 'Copy your token now' }).dispatchEvent(escape); });
        expect(escape.defaultPrevented).toBe(false);
    });

    it('refuses the browser\'s Back for as long as it is up, and keeps its entry for the next one', async () => {
        render(<Host />);
        await openSheet();
        await waitFor(() => expect(depth()).toBe(1));

        await pressBack();
        await waitFor(() => expect(depth()).toBe(1));
        await pressBack();
        await waitFor(() => expect(depth()).toBe(1));

        expect(screen.getByRole('dialog', { name: 'Copy your token now' })).toBeInTheDocument();
    });

    it('closes by its button alone, and gives its history entry back', async () => {
        const onDone = vi.fn();
        render(<Host onDone={onDone} />);
        const { user, sheet } = await openSheet();
        await waitFor(() => expect(depth()).toBe(1));

        await user.click(within(sheet).getByRole('button', { name: 'Done' }));

        expect(onDone).toHaveBeenCalledTimes(1);
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await waitFor(() => expect(depth()).toBe(0));
        expect(screen.getByRole('button', { name: 'Show token' })).toBeInTheDocument();
    });

    it('waits on the reader when its button is unavailable, and does not run it', async () => {
        const onDone = vi.fn();
        render(<Host onDone={onDone} doneDisabled />);
        const { user, sheet } = await openSheet();

        const done = within(sheet).getByRole('button', { name: 'Done' });
        await user.click(done);

        expect(done).toBeDisabled();
        expect(onDone).not.toHaveBeenCalled();
    });

    it('hands focus to the fallback when what opened it has gone', async () => {
        render(<Host openerLeaves />);
        const { user, sheet } = await openSheet();

        await user.click(within(sheet).getByRole('button', { name: 'Done' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(screen.queryByRole('button', { name: 'Show token' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Fallback target' })).toHaveFocus();
    });
});

describe('OnceShownSecretSheet and the layout', () => {
    it('holds the phone layout while it is up: a window that turns into a tablet changes nothing, and releases it when closed', async () => {
        const screenTo = installScreen(HANDSET);
        render(<Host />);
        expect(screen.getByTestId('layout')).toHaveTextContent('phone');
        const { user, sheet } = await openSheet();

        screenTo(TABLET);
        expect(screen.getByTestId('layout')).toHaveTextContent('phone');

        await user.click(within(sheet).getByRole('button', { name: 'Done' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(screen.getByTestId('layout')).toHaveTextContent('desktop');
    });
});
