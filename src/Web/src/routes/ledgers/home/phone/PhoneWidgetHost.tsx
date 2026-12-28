import type { ComponentType } from 'react';

import type { WidgetKey } from '../dashboardCatalog';
import type { LayoutWidget, WidgetSettings } from '../dashboardLayout';
import { useHome, WidgetFrameContext, type WidgetFrameValue } from '../homeContext';
import { WidgetBoundary } from '../WidgetPanel';
import { ActivityWidget } from '../widgets/ActivityWidget';
import { CashAheadWidget } from '../widgets/CashAheadWidget';
import { CashFlowWidget } from '../widgets/CashFlowWidget';
import { InvestmentsWidget } from '../widgets/InvestmentsWidget';
import { NetWorthWidget } from '../widgets/NetWorthWidget';
import { ReportTileWidget } from '../widgets/ReportTileWidget';
import { ThisMonthWidget } from '../widgets/ThisMonthWidget';
import { WatchlistWidget } from '../widgets/WatchlistWidget';
import { PhoneAccountsWidget } from './PhoneAccountsWidget';
import { PhoneBillsWidget } from './PhoneBillsWidget';
import { PhoneFeedsChecksWidget } from './PhoneFeedsChecksWidget';
import { PhoneProblemsWidget } from './PhoneProblemsWidget';
import { PhoneRecentTransactionsWidget } from './PhoneRecentTransactionsWidget';
import { PhoneReviewWidget } from './PhoneReviewWidget';

/**
 * Which component draws each widget on a phone. The widgets whose rows are dense (Problems, Bills,
 * To review, Feeds & checks, Recent transactions, Accounts) have phone drawings in this folder; the
 * charts and the rest are the desktop widgets, which fill the panel's width and read
 * `HomeContext.phone` where they have a compact form (Cash flow, Cash ahead). Every widget draws
 * its panel through `WidgetPanel`, which is the phone panel under `phone`.
 */
const PHONE_WIDGETS: Record<WidgetKey, ComponentType> = {
    problems: PhoneProblemsWidget,
    bills: PhoneBillsWidget,
    review: PhoneReviewWidget,
    'budget-pace': ThisMonthWidget,
    'cash-flow': CashFlowWidget,
    'recent-transactions': PhoneRecentTransactionsWidget,
    'data-health': PhoneFeedsChecksWidget,
    'net-worth': NetWorthWidget,
    investments: InvestmentsWidget,
    watchlist: WatchlistWidget,
    activity: ActivityWidget,
    accounts: PhoneAccountsWidget,
    report: ReportTileWidget,
    'cash-forecast': CashAheadWidget,
};

/**
 * One widget on the phone page: its frame (the settings it renders with, the draft the page holds
 * while its settings panel is open) and its error boundary. There is no edit frame: a phone does
 * not Customise the layout.
 */
export function PhoneWidgetHost({ widget, index, count }: { widget: LayoutWidget; index: number; count: number }) {
    const home = useHome();
    const draft = home.panelDraft(widget.id);
    const Widget = PHONE_WIDGETS[widget.key];

    const frame: WidgetFrameValue = {
        widget,
        settings: draft ?? widget.settings,
        settingsOpen: draft !== null,
        openSettings: () => home.openSettings(widget.id),
        setDraft: (settings: WidgetSettings) => home.setPanelDraft(widget.id, settings),
        closeSettings: (apply) => home.closeSettings(widget.id, apply),
        position: { column: widget.column, index, count },
    };

    return (
        <WidgetFrameContext.Provider value={frame}>
            <WidgetBoundary title={home.titleOf(widget)}>
                <Widget />
            </WidgetBoundary>
        </WidgetFrameContext.Provider>
    );
}
