import { useQuery } from '@tanstack/react-query';

import { fetchCurrentUser } from '@/lib/api';
import type { AttentionSeverity } from '@/lib/useLedgerAttention';
import { sentenceFor, useSystemAttention } from '@/lib/useSystemAttention';

export type SystemTab =
    | 'about'
    | 'appearance'
    | 'backups'
    | 'encryption'
    | 'mcp'
    | 'notifications'
    | 'upgrade'
    | 'users';

/**
 * Absent or unrecognised → About, mirroring `coerceSettingsTab` for the
 * per-ledger page. Exported so the route's `validateSearch` and the sidebar's
 * System section agree with this page on what a valid tab is.
 */
export function coerceSystemTab(value: unknown): SystemTab {
    return value === 'appearance' || value === 'backups' || value === 'encryption'
        || value === 'mcp' || value === 'notifications' || value === 'upgrade' || value === 'users'
        ? value
        : 'about';
}

/** Each section's name, as the tab strip, the phone's index rows and its crumbs print it. */
export const SYSTEM_TAB_LABELS: Readonly<Record<SystemTab, string>> = {
    about: 'About',
    appearance: 'Appearance',
    encryption: 'Encryption',
    backups: 'Backups',
    upgrade: 'Upgrade',
    mcp: 'MCP',
    notifications: 'Notifications',
    users: 'Users',
};

/** Tabs every signed-in user gets, admin or not. */
const OPEN_TABS: ReadonlySet<SystemTab> = new Set<SystemTab>(['about', 'appearance']);

export interface SystemTabEntry {
    id: SystemTab;
    label: string;
}

export interface SystemTabDot {
    severity: AttentionSeverity | null;
    sentence: string;
}

export interface SystemTabs {
    isAdmin: boolean;
    /** The read of who is signed in has not answered yet: whether the admin tabs exist is not known. */
    meIsPending: boolean;
    /** The sections the reader gets, in the desktop's order. */
    tabs: ReadonlyArray<SystemTabEntry>;
    /** The attention dot of a tab that has one. */
    dots: Partial<Record<SystemTab, SystemTabDot>>;
    /**
     * The tab a `?tab=` value names for this reader: an admin-only tab a non-admin somehow reaches
     * falls back to About. The underlying APIs are RequireAdmin; this is UX, not the security
     * boundary. Listed as the open set rather than `!== 'about'`, so adding another everyone-tab
     * does not silently make it admin-only.
     */
    resolve: (value: unknown) => SystemTab;
    /** Whether a tab is one everyone gets (About, Appearance), so it can be drawn before the sign-in read answers. */
    isOpen: (tab: SystemTab) => boolean;
}

/**
 * The System page's sections and what each one needs a look at: the model both layouts draw. The
 * desktop's tab strip and the phone's section index read the same list, the same order and the same
 * dots, so a section added or reordered here moves in both.
 *
 * The trail the gear starts is followed down to the tab that holds the thing (ADR-0102, amended
 * for ADR-0110). Upgrade carries the upgrade alone and Notifications everything else, so one
 * subject never lights two tabs.
 */
export function useSystemTabs(): SystemTabs {
    const userQuery = useQuery({ queryKey: ['me'], queryFn: fetchCurrentUser });
    const isAdmin = userQuery.data?.isAdmin ?? false;

    const attention = useSystemAttention();
    const dots: Partial<Record<SystemTab, SystemTabDot>> = {
        upgrade: {
            severity: attention.upgrade,
            sentence: sentenceFor(0, true, attention.upgradeVersion) ?? '',
        },
        notifications: {
            severity: attention.problems,
            sentence: sentenceFor(attention.problemCount, false, null) ?? '',
        },
    };

    const tab = (id: SystemTab): SystemTabEntry => ({ id, label: SYSTEM_TAB_LABELS[id] });
    const tabs: ReadonlyArray<SystemTabEntry> = isAdmin
        ? [
              tab('about'),
              // Appearance sits with About as the two tabs everyone gets.
              tab('appearance'),
              // Encryption before Backups: the master key is what makes a backup's
              // sealed secrets portable, so it's the more fundamental of the two —
              // and its own tab, not a card under Backups (ADR-0092). The key wraps
              // bank-feed tokens, the backup passphrase AND the Drive connection, so
              // filing it under one of the three would make "where is my master
              // key?" a hunt. It also has a lifecycle of its own (view, rotate).
              tab('encryption'),
              tab('backups'),
              // Next to Backups on purpose: an upgrade starts with a backup and the
              // two are read together (ADR-0110).
              tab('upgrade'),
              tab('mcp'),
              // Notifications reports on whether a backup actually happened, as
              // Upgrade does on the backup it takes.
              tab('notifications'),
              tab('users'),
          ]
        : [
              tab('about'),
              tab('appearance'),
          ];

    const resolve = (value: unknown): SystemTab => {
        const coerced = coerceSystemTab(value);
        return OPEN_TABS.has(coerced) || isAdmin ? coerced : 'about';
    };

    return { isAdmin, meIsPending: userQuery.isPending, tabs, dots, isOpen: (t) => OPEN_TABS.has(t), resolve };
}
