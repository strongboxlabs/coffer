// The investment register the reader last had open, so an installed Coffer can open on it
// (the manifest's start_url is /launch, which reads this).
//
// PER BROWSER, in localStorage, like the rail's width (lib/sidebarRail.ts) and the theme: an
// installed app and a tab are separate browsing contexts anyway, and a server value would
// arrive after the launch has already had to choose where to go. Written whenever an
// open investment register is shown (a closed one is shown but not remembered: the launch
// opens only what the rail lists), on any device and in any layout, so a visit in a browser
// tab updates it too. Cleared on sign-out, so the next person to sign in on this browser is not
// sent to the last person's account.
//
// Storage throws rather than returning null in a private window and in some embedded
// webviews (the same note as sidebarRail.ts): a launch shortcut must never take the page
// down, so every access is guarded, and a failure just means the launch opens the ledger list.

export const LAUNCH_REGISTER_KEY = 'coffer.launchRegister';

export interface LaunchRegister {
    ledgerId: string;
    accountId: string;
}

/** The remembered register; null when nothing usable is stored. */
export function readLaunchRegister(): LaunchRegister | null {
    try {
        const raw = window.localStorage.getItem(LAUNCH_REGISTER_KEY);
        if (raw === null) return null;
        const parsed: unknown = JSON.parse(raw);
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
        const { ledgerId, accountId } = parsed as Record<string, unknown>;
        if (typeof ledgerId !== 'string' || ledgerId === '') return null;
        if (typeof accountId !== 'string' || accountId === '') return null;
        return { ledgerId, accountId };
    } catch {
        return null;
    }
}

/** Remember the investment register now showing. */
export function writeLaunchRegister(ledgerId: string, accountId: string): void {
    try {
        window.localStorage.setItem(LAUNCH_REGISTER_KEY, JSON.stringify({ ledgerId, accountId }));
    } catch {
        // The launch will open the ledger list instead.
    }
}

/** Forget it (sign-out). */
export function clearLaunchRegister(): void {
    try {
        window.localStorage.removeItem(LAUNCH_REGISTER_KEY);
    } catch {
        // As above.
    }
}
