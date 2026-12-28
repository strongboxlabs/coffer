import { sheetEntriesOpen } from '@/components/ui/sheetHistory';

/**
 * Runs `then` once the sheet that is closing has given its history entry back.
 *
 * A sheet closed by its own state (a save that lands, a Done) leaves through the sheet module,
 * which steps the history back once after the render that unmounts it. A navigation made in
 * that same turn would write the page's new address onto the sheet's entry, and the step back
 * would then land on the page's old one. So a write that follows a sheet closing waits for the
 * step to arrive. With no sheet entry open it runs at once.
 *
 * It does not close anything itself: the caller closes the sheet (state), and the module's own
 * step is the one that is waited for. Where the caller has no state to change, `leaveSheetsThen`
 * (routes/ledgers/phone/GoToLeave) gives the entries back and then runs.
 */

/** How long to wait for the step before running anyway: a save's landing must never do nothing. */
const ARRIVAL_GUARD_MS = 1000;

export function settleSheetsThen(then: () => void): void {
    if (sheetEntriesOpen() === 0) {
        then();
        return;
    }
    let done = false;
    const arrived = () => {
        if (done) return;
        done = true;
        window.removeEventListener('popstate', arrived);
        clearTimeout(guard);
        then();
    };
    // Registered after the sheet module's own `popstate` listener, so the sheets have been
    // told to close by the time `then` runs.
    window.addEventListener('popstate', arrived);
    const guard = setTimeout(arrived, ARRIVAL_GUARD_MS);
}
