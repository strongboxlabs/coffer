import {
    AlarmClock,
    BarChart3,
    LayoutDashboard,
    LineChart,
    ListTree,
    Settings,
    Target,
} from 'lucide-react';

/**
 * The ledger's destinations, in the order the rail draws them. One list for the rail
 * and for the phone's Go-to sheet, so the two cannot disagree on what a ledger holds.
 */
export const DESTINATIONS = [
    { to: '/ledgers/$ledgerId', label: 'Overview', icon: LayoutDashboard, suffix: '' },
    { to: '/ledgers/$ledgerId/budget', label: 'Budget', icon: Target, suffix: '/budget' },
    // Structure (ADR-0111): accounts, categories and tags, one entry with a tab each. It opens
    // on Accounts. Exact on that path, because /accounts/<id> is a register, which is not
    // Structure; the other two tabs are named so they light the entry too.
    {
        to: '/ledgers/$ledgerId/accounts', label: 'Structure', icon: ListTree, suffix: '/accounts',
        exact: true, alsoUnder: ['/categories', '/tags'],
    },
    { to: '/ledgers/$ledgerId/reports', label: 'Reports', icon: BarChart3, suffix: '/reports' },
    { to: '/ledgers/$ledgerId/securities', label: 'Securities', icon: LineChart, suffix: '/securities' },
    { to: '/ledgers/$ledgerId/reminders', label: 'Reminders', icon: AlarmClock, suffix: '/reminders' },
    { to: '/ledgers/$ledgerId/settings', label: 'Settings', icon: Settings, suffix: '/settings' },
] as const;

export type Destination = (typeof DESTINATIONS)[number];

/** Whether the pathname is on a destination (or, for Structure, one of its tabs). */
export function isActiveDestination(d: Destination, ledgerId: string, pathname: string): boolean {
    const base = `/ledgers/${ledgerId}`;
    const target = `${base}${d.suffix}`;
    if (d.suffix === '') return pathname === base;
    if ('exact' in d && d.exact) {
        if (pathname === target) return true;
        return 'alsoUnder' in d
            && d.alsoUnder.some((s) => pathname === `${base}${s}` || pathname.startsWith(`${base}${s}/`));
    }
    return pathname === target || pathname.startsWith(`${target}/`);
}

/**
 * The System gear's label: the install's attention sentence is the button's own name, so
 * the dot beside it is decorative and not read a second time.
 */
export function systemGearLabel(gearSentence: string | null | undefined): string {
    return gearSentence ? `System settings: ${gearSentence}` : 'System settings';
}
