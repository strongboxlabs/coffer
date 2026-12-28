import { act } from '@testing-library/react';

/**
 * Presses the browser's Back and returns once the page has handled it. jsdom's
 * `history.back()` is asynchronous: the state and the `popstate` change a task later, so
 * an assertion made right after the call sees the history as it was. This waits for the
 * `popstate`, then one more task for whatever handled it.
 */
export async function pressBack(): Promise<void> {
    await act(async () => {
        await new Promise<void>((resolve) => {
            window.addEventListener('popstate', () => setTimeout(resolve, 0), { once: true });
            window.history.back();
        });
    });
}

/**
 * Runs `action` (a tap that closes a sheet), then lets the history settle and returns how
 * many `popstate` events arrived meanwhile. Each closed sheet gives back one entry, so this
 * counts the entries given back: a second, late pop shows as a second event. jsdom delivers
 * a `go` a task later; the quiet period is several tasks long.
 */
export async function popsDuring(action: () => Promise<void>): Promise<number> {
    let pops = 0;
    const count = () => { pops += 1; };
    window.addEventListener('popstate', count);
    try {
        await action();
        await act(async () => {
            await new Promise<void>((resolve) => setTimeout(resolve, 150));
        });
    } finally {
        window.removeEventListener('popstate', count);
    }
    return pops;
}
