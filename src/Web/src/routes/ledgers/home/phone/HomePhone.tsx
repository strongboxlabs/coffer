import { useMemo } from 'react';
import { Link, useParams } from '@tanstack/react-router';

import { LedgerConversionNote } from '@/components/LedgerConversionNote';
import { useEffectiveLedger } from '@/components/useEffectiveLedger';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { MainArea } from '@/components/ui/SidebarLayout';
import { Panel, PanelBody, PanelHead } from '@/components/ui/Panel';
import { Skeleton } from '@/components/ui/Skeleton';
import { todayInputValue } from '@/lib/dates';
import { useHideRail } from '@/lib/shellChrome';
import { useLedgerRole } from '@/lib/useLedgerRole';

import { DesktopOnlyNote } from '../../phone/DesktopOnlyNote';
import { GoToMenu } from '../../phone/GoToMenu';
import { PhoneTitleBar } from '../../register/investment/phone/PhoneControls';
import type { WidgetKey } from '../dashboardCatalog';
import { HomeContext } from '../homeContext';
import { useFeedConnections, useRailAccounts, useReminderList } from '../queries';
import { PhoneAttention } from './PhoneAttention';
import { PhoneTextButton, PHONE_TEXT_LINK } from './phoneParts';
import { PhoneWidgetHost } from './PhoneWidgetHost';
import { useHomePhoneContext } from './useHomePhoneContext';

/**
 * The Overview on a phone (ADR-0132 D2, as amended by ADR-0134 D2 (amendments)): the rail is hidden
 * and the title bar carries a Menu button (the Go to sheet) and the ledger's name; under it the
 * page's header (the h1 with a "View only" chip for a viewer, the attention sentence in its narrow
 * form, the conversion note), then the saved layout's widgets in one column, main then side,
 * visible ones only. It reads the same data through the same hooks as the desktop page and sends
 * the same requests.
 *
 * What a phone does not do: Customise (ADR-0134 C14: the page says where to, and links to the Layout
 * choice, ADR-0135 D6), and the desktop's
 * Overview columns. A widget's head menu still hides it, moves it between columns (the order of the
 * one column) and opens its settings.
 *
 * The widgets that open a dialog (Post or skip…, Edit series…, Review…) open the desktop's own
 * hosts, which draw as sheets on a phone.
 */
export function HomePhone() {
    useHideRail();
    // The rail is what remembers the last ledger on the desktop, and it is not drawn here: the
    // same hook writes the memory, so a reload of the tab comes back to this ledger.
    useEffectiveLedger();
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const today = todayInputValue();
    const { ledger, canEdit, isOwner } = useLedgerRole(ledgerId);
    const { prefs, context, widgets } = useHomePhoneContext({ ledgerId, today, canEdit, isOwner });
    const accounts = useRailAccounts(ledgerId);

    const noAccounts = accounts.isSuccess && !accounts.data.some((a) => a.accountType !== 'category');
    const visible = useMemo(
        () => new Set<WidgetKey>(prefs.layout.widgets.filter((w) => w.visible).map((w) => w.key)),
        [prefs.layout],
    );

    return (
        <MainArea>
            <PhoneTitleBar
                ledgerId={ledgerId}
                ledgerName={null}
                accountName={ledger?.name ?? 'Ledger'}
                leading={<GoToMenu />}
                titleAs="p"
                onSelect={null}
                onMore={null}
            />
            <div className="relative min-h-0 flex-1">
                <div role="region" aria-label="Overview" tabIndex={-1} className="absolute inset-0 overflow-y-auto focus-visible:outline-none">
                    <HomeContext.Provider value={context}>
                        <div className="space-y-4 px-4 pb-safe pt-4">
                            <header className="space-y-1">
                                <div className="flex items-center justify-between gap-3">
                                    <h1 className="text-xl font-semibold tracking-tight">Overview</h1>
                                    {canEdit ? null : (
                                        <span className="rounded-full bg-chip-neutral px-2 py-0.5 text-xs font-medium text-chip-neutral-text">View only</span>
                                    )}
                                </div>
                                <PhoneAttention visible={visible} />
                                {/* The one ledger-level note on converted totals (ADR-0114 D7). */}
                                <LedgerConversionNote ledgerId={ledgerId} />
                            </header>
                            {prefs.query.isError ? (
                                <div role="alert" className="flex flex-wrap items-center justify-between gap-2 border border-state-warning/40 bg-state-warning-soft px-3 text-sm text-state-warning">
                                    <span className="py-2">Your Overview layout couldn&apos;t load; showing the default.</span>
                                    <PhoneTextButton pending={prefs.query.isFetching} onClick={() => void prefs.query.refetch()}>Retry</PhoneTextButton>
                                </div>
                            ) : null}
                            {noAccounts ? (
                                <GetGoing ledgerId={ledgerId} />
                            ) : prefs.query.isPending ? (
                                <LoadingPlaceholder />
                            ) : (
                                <div className="flex flex-col gap-4" data-column="single">
                                    {widgets.map((w, i) => (
                                        <PhoneWidgetHost key={w.id} widget={w} index={i} count={widgets.length} />
                                    ))}
                                </div>
                            )}
                            <div className="pb-4"><DesktopOnlyNote sentence="Customise the Overview on the desktop layout." /></div>
                        </div>
                    </HomeContext.Provider>
                </div>
            </div>
            <ConfirmDialog
                open={prefs.stale !== null}
                placement="sheet"
                title="Your layout changed somewhere else"
                body="Another save came first, perhaps in another tab. Keep the layout you have here, or reload the one that was saved."
                confirmLabel="Keep mine"
                cancelLabel="Reload theirs"
                isConfirming={prefs.save.isPending}
                onConfirm={() => prefs.keepMine()}
                onCancel={() => prefs.reloadTheirs()}
            />
        </MainArea>
    );
}

/** Placeholder frames while the stored layout is read, so nothing jumps when it lands. */
function LoadingPlaceholder() {
    return (
        <div aria-busy="true" aria-label="Loading the Overview" className="flex flex-col gap-4">
            {[0, 1, 2].map((i) => (
                <Panel key={i}>
                    <PanelHead className="min-h-control-44px py-0"><Skeleton className="h-control-20px w-fixed-96px" /></PanelHead>
                    <div className="p-4"><Skeleton className="h-fixed-96px" /></div>
                </Panel>
            ))}
        </div>
    );
}

/** In place of the columns until the ledger has an account: a checklist that ticks from real state. */
function GetGoing({ ledgerId }: { ledgerId: string }) {
    const { isOwner: owner, canEdit: editor } = useLedgerRole(ledgerId);
    const feeds = useFeedConnections(ledgerId);
    const reminders = useReminderList(ledgerId);
    const tick = (done: boolean) => <span aria-hidden className={done ? 'text-text' : 'text-text-subtle'}>{done ? '☑' : '☐'}</span>;
    const row = 'flex min-h-control-44px items-center gap-2';
    return (
        <Panel>
            <PanelHead><h2 className="text-sm font-semibold">Get this ledger going</h2></PanelHead>
            <PanelBody>
                <ul className="text-sm">
                    {owner ? <li className={row}>{tick(false)} <Link to="/imports/moneydance" className={PHONE_TEXT_LINK}>Import from Moneydance</Link></li> : null}
                    {editor ? <li className={row}>{tick(false)} <Link to="/ledgers/$ledgerId/accounts" params={{ ledgerId }} className={PHONE_TEXT_LINK}>Add an account</Link></li> : null}
                    {owner ? (
                        <li className={row}>{tick((feeds.data?.length ?? 0) > 0)} <Link to="/ledgers/$ledgerId/settings" params={{ ledgerId }} search={{ tab: 'feeds' }} className={PHONE_TEXT_LINK}>Connect a bank feed</Link></li>
                    ) : null}
                    {editor ? (
                        <li className={row}>{tick((reminders.data?.length ?? 0) > 0)} <Link to="/ledgers/$ledgerId/reminders" params={{ ledgerId }} className={PHONE_TEXT_LINK}>Create a reminder</Link></li>
                    ) : null}
                    {!editor ? <li className="text-text-muted">This ledger has no accounts yet; an owner or editor adds them.</li> : null}
                </ul>
            </PanelBody>
        </Panel>
    );
}
