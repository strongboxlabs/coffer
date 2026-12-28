import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

import { ToastProvider } from './Toast';
import { TOAST_TIMEOUT_MS, useToast } from './toastContext';

// One notice at a time, replaced and never stacked, gone on the next press or after a
// delay, announced as an alert.

function Raiser({ messages }: { messages: string[] }) {
    const toast = useToast();
    return (
        <>
            {messages.map((m) => (
                <button key={m} type="button" onClick={() => toast.show(m)}>{`Raise ${m}`}</button>
            ))}
            <button type="button" onClick={toast.dismiss}>Take down</button>
        </>
    );
}

function setup(messages: string[] = ['first notice', 'second notice']) {
    return render(
        <ToastProvider>
            <Raiser messages={messages} />
            <p>page content</p>
        </ToastProvider>,
    );
}

const raise = (message: string) => fireEvent.click(screen.getByRole('button', { name: `Raise ${message}` }));

describe('Toast', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it('shows nothing until a message is raised', () => {
        setup();
        expect(screen.getByText('page content')).toBeInTheDocument();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('shows a message as an alert', () => {
        setup();
        raise('first notice');
        expect(screen.getByRole('alert')).toHaveTextContent('first notice');
    });

    it('replaces the message on screen instead of stacking', () => {
        setup();
        raise('first notice');
        raise('second notice');
        expect(screen.getAllByRole('alert')).toHaveLength(1);
        expect(screen.getByRole('alert')).toHaveTextContent('second notice');
        expect(screen.queryByText('first notice')).toBeNull();
    });

    it('goes after the timeout', () => {
        setup();
        raise('first notice');
        act(() => {
            vi.advanceTimersByTime(TOAST_TIMEOUT_MS - 1);
        });
        expect(screen.getByRole('alert')).toHaveTextContent('first notice');
        act(() => {
            vi.advanceTimersByTime(1);
        });
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.getByText('page content')).toBeInTheDocument();
    });

    it('starts its time over when a message replaces another', () => {
        setup();
        raise('first notice');
        act(() => {
            vi.advanceTimersByTime(TOAST_TIMEOUT_MS - 1000);
        });
        raise('second notice');
        act(() => {
            vi.advanceTimersByTime(TOAST_TIMEOUT_MS - 1000);
        });
        expect(screen.getByRole('alert')).toHaveTextContent('second notice');
        act(() => {
            vi.advanceTimersByTime(1000);
        });
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('goes on the next press anywhere', () => {
        setup();
        raise('first notice');
        expect(screen.getByRole('alert')).toBeInTheDocument();
        fireEvent.pointerDown(screen.getByText('page content'));
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.getByText('page content')).toBeInTheDocument();
    });

    it('does not go on the press that raised it', () => {
        setup();
        const button = screen.getByRole('button', { name: 'Raise first notice' });
        // A press is pointerdown, then click: the notice is raised by the click.
        fireEvent.pointerDown(button);
        fireEvent.click(button);
        expect(screen.getByRole('alert')).toHaveTextContent('first notice');
    });

    it('can be taken down by the screen', () => {
        setup();
        raise('first notice');
        fireEvent.click(screen.getByRole('button', { name: 'Take down' }));
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('stops listening and timing once gone', () => {
        const add = vi.spyOn(document, 'addEventListener');
        const remove = vi.spyOn(document, 'removeEventListener');
        setup();
        raise('first notice');
        const added = add.mock.calls.filter(([type]) => type === 'pointerdown').length;
        expect(added).toBe(1);
        fireEvent.pointerDown(document.body);
        expect(screen.queryByRole('alert')).toBeNull();
        expect(remove.mock.calls.filter(([type]) => type === 'pointerdown')).toHaveLength(added);
        expect(vi.getTimerCount()).toBe(0);
        add.mockRestore();
        remove.mockRestore();
    });

    it('does nothing outside a provider', () => {
        render(<Raiser messages={['loose']} />);
        raise('loose');
        expect(screen.getByRole('button', { name: 'Raise loose' })).toBeInTheDocument();
        expect(screen.queryByRole('alert')).toBeNull();
    });
});
