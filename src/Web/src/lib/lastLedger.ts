// The ledger this tab was last in, for the rail on a page that has no ledger of its own
// (System, the home page, an import).
//
// PER TAB, in sessionStorage: it survives a reload of the tab (System -> Upgrades ends with a
// Reload, and a browser refresh is the same), and a new tab starts at the first ledger the list
// offers. Not localStorage: two tabs open on two ledgers must not move each other's rail.
//
// Only an id is stored, and the reader of it (AuthedSidebar) uses it only while the ledger list
// still offers that id, so a deleted or left ledger is never opened from here. Signing out
// forgets it (clearLastLedgerId), so the next reader to sign in on this tab starts at the first
// ledger their own list offers, not at where the previous reader was. The same try/catch as
// lib/sidebarRail.ts and lib/usePersistedDisclosure.ts: storage throws rather than returning null
// in a private window and in some embedded webviews, and a rail's memory must never take the
// page down with it.

export const LAST_LEDGER_STORAGE_KEY = 'coffer.lastLedgerId';

/** The ledger id this tab last viewed; undefined when none is stored or storage cannot be read. */
export function readLastLedgerId(): string | undefined {
    try {
        const raw = window.sessionStorage.getItem(LAST_LEDGER_STORAGE_KEY);
        return raw === null || raw === '' ? undefined : raw;
    } catch {
        return undefined;
    }
}

/** Remember the ledger this tab is in. A write that storage refuses only costs the memory. */
export function writeLastLedgerId(ledgerId: string): void {
    try {
        window.sessionStorage.setItem(LAST_LEDGER_STORAGE_KEY, ledgerId);
    } catch {
        // The rail just will not keep it across a reload.
    }
}

/** Forget it, on sign-out. A refusal from storage leaves it, which the visibility check still bounds. */
export function clearLastLedgerId(): void {
    try {
        window.sessionStorage.removeItem(LAST_LEDGER_STORAGE_KEY);
    } catch {
        // Nothing more to do: the id is only ever used while the signed-in list offers it.
    }
}
