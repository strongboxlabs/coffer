import { useCallback, type MouseEvent } from 'react';
import { useRouter } from '@tanstack/react-router';

import { sheetEntriesOpen } from '@/components/ui/sheetHistory';

// Leaving the Go to sheet for another page without leaving a spare history entry behind.
//
// An open sheet owns a state-only history entry (components/ui/sheetHistory.ts). A navigation
// made while it is open would push the new page on top of that entry, so the history would read
// page, the sheet's entry, the new page: the next Back would land on the sheet's entry (the old
// page again), and the sheet module would bounce off it with a second step, and a Forward from
// the old page would be bounced too. So a link out of the sheet first gives the sheets' entries
// back (one Back, which the sheet module takes as the Back that closes them) and navigates once
// it has arrived: the history then reads page, new page, as a plain link would leave it.

/** How long to wait for the Back to arrive before navigating anyway: a link must never do nothing. */
const ARRIVAL_GUARD_MS = 1000;

/** A leave is under way: a second tap meanwhile would step back twice, off the page. */
let leaving = false;

/**
 * Runs `navigate` once the open sheets' history entries are given back. With none open it
 * runs at once; a second call while one is waiting is dropped.
 */
export function leaveSheetsThen(navigate: () => void): void {
    if (leaving) return;
    const depth = sheetEntriesOpen();
    if (depth === 0) {
        navigate();
        return;
    }
    leaving = true;
    const arrived = () => {
        if (!leaving) return;
        leaving = false;
        window.removeEventListener('popstate', arrived);
        clearTimeout(guard);
        navigate();
    };
    // Registered after the sheet module's own `popstate` listener, so the sheets have been
    // told to close by the time the navigation starts.
    window.addEventListener('popstate', arrived);
    // `arrived` only runs from the event or this timer, both after `guard` is assigned.
    const guard = setTimeout(arrived, ARRIVAL_GUARD_MS);
    window.history.go(-depth);
}

/**
 * The click handler for a link that leaves the sheet. A plain tap leaves through
 * `leaveSheetsThen`; a modified one (a new tab, a new window) is the browser's, and a link
 * with no address is left alone.
 */
export function useLeaveSheets(): (event: MouseEvent<HTMLElement>) => void {
    const router = useRouter();
    return useCallback((event) => {
        if (event.defaultPrevented || event.button !== 0) return;
        if (event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return;
        const anchor = event.currentTarget;
        const target = anchor.getAttribute('target');
        if (target !== null && target !== '_self') return;
        const href = anchor.getAttribute('href');
        if (href === null) return;
        event.preventDefault();
        leaveSheetsThen(() => { void router.navigate({ href }); });
    }, [router]);
}
