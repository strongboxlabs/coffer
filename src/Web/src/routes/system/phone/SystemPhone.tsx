import type { ReactNode } from 'react';
import { useNavigate, useRouter, useRouterState, useSearch } from '@tanstack/react-router';

import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { MainArea } from '@/components/ui/SidebarLayout';
import { cn } from '@/lib/cn';
import { useHideRail } from '@/lib/shellChrome';

import { GoToMenu } from '../../ledgers/phone/GoToMenu';
import { PhoneFieldScope } from '../../ledgers/phone/PhoneFieldScope';
import { PhoneSectionIndex, type SectionRow } from '../../ledgers/phone/PhoneSectionIndex';
import { PhoneSectionPage } from '../../ledgers/phone/PhoneSectionPage';
import { PhoneTitleBar } from '../../ledgers/register/investment/phone/PhoneControls';
import {
    SYSTEM_TAB_LABELS, coerceSystemTab, useSystemTabs, type SystemTab,
} from '../useSystemTabs';
import { AboutPhone } from './AboutPhone';
import { AppearancePhone } from './AppearancePhone';
import { BackupsPhone } from './BackupsPhone';
import { EncryptionPhone } from './EncryptionPhone';
import { McpPhone } from './McpPhone';
import { NotificationsPhone } from './NotificationsPhone';
import { UpgradePhone } from './UpgradePhone';
import { UsersPhone } from './UsersPhone';

declare module '@tanstack/history' {
    interface HistoryState {
        /** Set when the index opened a section, so the section's back chevron steps back. */
        fromIndex?: boolean;
    }
}

/**
 * System on a phone (ADR-0135 D1): an index of sections, each its own page. The rail is hidden and the
 * index's title bar carries the Menu button (the Go to sheet), as the Overview's does; a section's
 * bar carries a back chevron and the crumb `System / <Section>` instead.
 *
 * With no `tab` in the address the page is the index; `?tab=<section>` opens that section directly
 * (the Drive return, the Go to sheet's System link, the desk-only note's link). A tab a reader may not
 * have, or one that is unknown, is coerced as the desktop coerces it (`useSystemTabs`), then opened.
 * Appearance comes first on the phone and About second (the Layout row is what a phone needs first);
 * an admin has six more, in the desktop's order, with the desktop's attention dots on Upgrade and
 * Notifications. Whoever is not an admin has the two, and so does a reader whose sign-in read failed;
 * while it is still being read the two are drawn and the rest arrive when it answers.
 *
 * The back chevron follows the history rule (ADR-0135 D1): a section the index opened carries a
 * `fromIndex` marker in the history state, and the chevron steps back to the index entry; a section
 * opened by address (no marker) replaces itself with the index. Either way the history never holds
 * two index entries in a row. The sheets' own history entries copy the state, so the marker survives
 * them.
 *
 * Each section draws over the same hooks as the desktop's tab. Backups, Upgrade, MCP and Users are
 * drawn by their own components; the sections whose desktop drawing is a typed command, a connection
 * or a file stay on the desktop layout, each with its note (ADR-0135 D6).
 */
export function SystemPhone() {
    useHideRail();
    const search = useSearch({ strict: false }) as { tab?: string };
    const { isAdmin, meIsPending, tabs, dots, isOpen, resolve } = useSystemTabs();

    if (search.tab === undefined) {
        // Appearance first, About second; the rest as the desktop orders them.
        const open = [...tabs].sort((a, b) => rank(a.id) - rank(b.id));
        const rows: SectionRow[] = open.map((t) => {
            const dot = dots[t.id];
            return {
                id: t.id,
                label: t.label,
                attention: dot?.severity ? { kind: 'dot', sentence: dot.sentence, severity: dot.severity } : undefined,
            };
        });
        return <SystemIndex rows={rows} />;
    }

    const wanted = coerceSystemTab(search.tab);
    // Who is signed in is not known yet, so whether a reader may open an admin section is not either:
    // the section's frame is drawn with nothing in it, and nothing flips to About and back.
    const tab: SystemTab = meIsPending && !isOpen(wanted) ? wanted : resolve(search.tab);
    const waiting = meIsPending && !isOpen(wanted);
    return <SystemSection tab={tab} isAdmin={isAdmin} waiting={waiting} />;
}

/** The phone's order: Appearance, About, then the desktop's order of the rest. */
function rank(id: SystemTab): number {
    return id === 'appearance' ? -2 : id === 'about' ? -1 : 0;
}

function SystemIndex({ rows }: { rows: readonly SectionRow[] }) {
    const navigate = useNavigate();
    return (
        <PhoneFieldScope>
            <MainArea>
                <PhoneTitleBar
                    accountName="System"
                    leading={<GoToMenu />}
                    onSelect={null}
                    onMore={null}
                />
                <div className="relative min-h-0 flex-1">
                    <div
                        role="region"
                        aria-label="System"
                        tabIndex={-1}
                        className="absolute inset-0 overflow-y-auto focus-visible:outline-none"
                    >
                        <div className="space-y-3 px-4 pb-safe pt-4">
                            <p className={cn('text-text-muted', PHONE_FIELD_TEXT.note)}>
                                Deployment-wide settings.
                            </p>
                            <PhoneSectionIndex
                                title="System"
                                rows={rows}
                                // The marker tells the section page it was opened from the index, so its
                                // back chevron steps back instead of stacking a second index entry.
                                onOpen={(id) => void navigate({
                                    to: '/system',
                                    search: { tab: id as SystemTab },
                                    state: { fromIndex: true },
                                })}
                            />
                        </div>
                    </div>
                </div>
            </MainArea>
        </PhoneFieldScope>
    );
}

function SystemSection({ tab, isAdmin, waiting }: { tab: SystemTab; isAdmin: boolean; waiting: boolean }) {
    const router = useRouter();
    const navigate = useNavigate();
    const fromIndex = useRouterState({
        select: (s) => s.location.state.fromIndex === true,
    });
    const onBack = () => {
        if (fromIndex) router.history.back();
        else void navigate({ to: '/system', search: {}, replace: true });
    };
    const trail = [
        { label: 'System', to: { to: '/system' as const } },
        { label: SYSTEM_TAB_LABELS[tab] },
    ];

    if (tab === 'appearance' && !waiting) {
        return <PhoneFieldScope><AppearancePhone trail={trail} onBack={onBack} /></PhoneFieldScope>;
    }
    return (
        <PhoneFieldScope>
            <PhoneSectionPage trail={trail} onBack={onBack}>
                {waiting ? <p className="text-sm text-text-muted">Loading…</p> : sectionBody(tab, isAdmin)}
            </PhoneSectionPage>
        </PhoneFieldScope>
    );
}

/** What each section draws. An admin section is drawn for an admin only (the APIs are RequireAdmin too). */
function sectionBody(tab: SystemTab, isAdmin: boolean): ReactNode {
    switch (tab) {
        case 'about':
            return <AboutPhone />;
        case 'encryption':
            return isAdmin ? <EncryptionPhone /> : null;
        case 'backups':
            return isAdmin ? <BackupsPhone /> : null;
        case 'upgrade':
            return isAdmin ? <UpgradePhone /> : null;
        case 'mcp':
            return isAdmin ? <McpPhone /> : null;
        case 'notifications':
            return isAdmin ? <NotificationsPhone /> : null;
        case 'users':
            return isAdmin ? <UsersPhone /> : null;
        case 'appearance':
            return null;
    }
}
