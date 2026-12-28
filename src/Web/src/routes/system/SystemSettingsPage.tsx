import { useNavigate, useSearch } from '@tanstack/react-router';

import { AttentionDot } from '@/components/AttentionDot';
import { Breadcrumb } from '@/components/ui/Breadcrumb';
import { MainArea, MainPane, TopBar } from '@/components/ui/SidebarLayout';

import { AboutPanel } from './AboutPanel';
import { AppearancePanel } from './AppearancePanel';
import { BackupsPanel } from './BackupsPanel';
import { MasterKeyPanel } from './MasterKeyPanel';
import { McpSettingsPanel } from './McpSettingsPanel';
import { McpConnectedAppsPanel } from './McpConnectedAppsPanel';
import { McpAuditPanel } from './McpAuditPanel';
import { NotificationsPanel } from './NotificationsPanel';
import { UpgradePanel } from './UpgradePanel';
import { UsersPanel } from './UsersPanel';
import { coerceSystemTab, useSystemTabs, type SystemTab } from './useSystemTabs';

// The tab model lives in useSystemTabs (the phone's section index reads it too); the route's
// validateSearch and the sidebar still import these from here.
export { coerceSystemTab, type SystemTab };

/**
 * `/system` — deployment-wide (non-ledger) settings (ADR-0060). Reached from
 * the gear by the brand. Tabbed like the per-ledger Settings page, but its
 * scope is the whole install: About (version, for everyone) plus the
 * admin-only tabs — Encryption, Backups, MCP, Users. Those are hidden for
 * non-admins and the underlying APIs are RequireAdmin — this page is UX, not
 * the security boundary. Future system tabs slot in here.
 */
export function SystemSettingsPage() {
    const { isAdmin, tabs, dots, resolve } = useSystemTabs();

    // The tab lives in the URL (ADR-0090), so it can be linked, bookmarked and
    // reached with the back button — and so the sidebar's System section can
    // point at individual tabs.
    //
    // Not component state seeded only from `?tab=backups` (the Google Drive
    // OAuth callback): then every other value falls through to About, so
    // `?tab=mcp` silently shows the wrong tab, and switching tabs leaves the URL
    // stale — a reload or a shared link never lands where you were.
    const navigate = useNavigate();
    const search = useSearch({ strict: false }) as { tab?: string };

    // If a non-admin somehow lands on an ADMIN tab, fall back to About (useSystemTabs).
    const activeTab: SystemTab = resolve(search.tab);

    const setTab = (next: SystemTab) =>
        navigate({
            to: '/system',
            search: next === 'about' ? {} : { tab: next },
            replace: true,   // tab switching shouldn't stack history entries
        });

    return (
        <MainArea>
            <TopBar>
                {/* Just "System" (ADR-0090). "All ledgers / System" would
                    assert a hierarchy that does not exist: /system is a SIBLING
                    of / in the router, and its scope is the whole install — the
                    ledger list does not contain it. Nor is a breadcrumb the way
                    back to the ledger list; the sidebar owns that. */}
                <Breadcrumb items={[{ label: 'System' }]} />
            </TopBar>
            <MainPane>
                <div className="mx-auto max-w-5xl space-y-4 p-5">
                    <header>
                        <h1 className="text-xl font-semibold tracking-tight">System</h1>
                        <p className="mt-0.5 text-sm text-text-muted">
                            Deployment-wide settings.
                        </p>
                    </header>

                    <nav
                        role="tablist"
                        aria-label="System sections"
                        className="flex items-end border-b border-border text-xs"
                    >
                        {tabs.map((t) => (
                            <button
                                key={t.id}
                                type="button"
                                role="tab"
                                aria-selected={activeTab === t.id}
                                onClick={() => setTab(t.id)}
                                className={
                                    '-mb-px border-b-2 px-3 py-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent '
                                    + (activeTab === t.id
                                        ? 'border-accent font-semibold text-text'
                                        : 'border-transparent text-text-muted hover:text-text')
                                }
                            >
                                {t.label}
                                {dots[t.id]?.severity ? (
                                    <>
                                        {/* A real space: the tab's accessible name is label then
                                            sentence, and inline children join without one. */}
                                        {' '}
                                        <AttentionDot
                                            severity={dots[t.id]!.severity}
                                            context={t.label}
                                            sentence={dots[t.id]!.sentence}
                                            className="ml-0.5 align-middle"
                                        />
                                    </>
                                ) : null}
                            </button>
                        ))}
                    </nav>

                    {activeTab === 'about' ? <AboutPanel /> : null}
                    {activeTab === 'appearance' ? <AppearancePanel /> : null}
                    {activeTab === 'backups' && isAdmin ? <BackupsPanel /> : null}
                    {activeTab === 'encryption' && isAdmin ? <MasterKeyPanel /> : null}
                    {activeTab === 'upgrade' && isAdmin ? (
                        <UpgradePanel onOpenBackups={() => setTab('backups')} />
                    ) : null}
                    {activeTab === 'notifications' && isAdmin ? (
                        <NotificationsPanel />
                    ) : null}
                    {activeTab === 'mcp' && isAdmin ? (
                        <div className="space-y-4">
                            <McpSettingsPanel />
                            <McpConnectedAppsPanel />
                            <McpAuditPanel />
                        </div>
                    ) : null}
                    {activeTab === 'users' && isAdmin ? <UsersPanel /> : null}
                </div>
            </MainPane>
        </MainArea>
    );
}
