import { Component, useContext, useState, type ReactNode } from 'react';

import { Button } from '@/components/ui/Button';
import { ContextMenu, type ContextMenuAnchor } from '@/components/ui/ContextMenu';
import { Panel, PanelHead } from '@/components/ui/Panel';
import { RowActionsButton } from '@/components/ui/RowActionsButton';
import { errorMessage } from '@/lib/errorMessage';

import { hasSettings, type ChoiceOption } from './dashboardCatalog';
import { HomeContext, useHome, useWidgetFrame, widgetDomId } from './homeContext';
import { PhoneWidgetPanel } from './phone/PhoneWidgetPanel';
import { PhoneTextButton } from './phone/phoneParts';
import { SettingsPanel } from './SettingsPanel';

/**
 * The shell every home widget renders in: a panel with an `<h2>` title, a
 * right-aligned link to the page behind it, and a kebab (Settings…, Hide, Move to
 * other column, Customise layout…). The panel is a size container, so a widget lays
 * itself out compact below 320px of its own width, whatever the page width.
 */
export function WidgetPanel({ title, link, choices, children }: {
    title: ReactNode;
    link?: ReactNode;
    /** The options of a setting whose options are the widget's own data (Cash ahead's
     *  accounts), by setting name, as the widget has them now. */
    choices?: Readonly<Record<string, readonly ChoiceOption[]>>;
    children: ReactNode;
}) {
    const home = useHome();
    const frame = useWidgetFrame();
    const [menu, setMenu] = useState<ContextMenuAnchor | null>(null);
    const name = home.titleOf(frame.widget);

    // The phone's Overview draws the panel with an actions sheet in place of the popover menu.
    if (home.phone) {
        return (
            <PhoneWidgetPanel title={title} link={link} choices={choices}>
                {children}
            </PhoneWidgetPanel>
        );
    }

    const items = [
        ...(hasSettings(frame.widget.key)
            ? [{ id: 'settings', label: 'Settings…', onSelect: frame.openSettings, disabled: !home.layoutWritable }]
            : []),
        { id: 'hide', label: 'Hide', onSelect: () => home.hide(frame.widget.id), disabled: !home.layoutWritable },
        {
            id: 'move',
            label: 'Move to other column',
            onSelect: () => home.moveToOtherColumn(frame.widget.id),
            disabled: !home.layoutWritable,
        },
        { id: 'customise', label: 'Customise layout…', onSelect: home.customise, disabled: !home.layoutWritable },
    ];

    return (
        <Panel id={widgetDomId(frame.widget.id)} tabIndex={-1} className="@container/panel focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
            <PanelHead className="gap-3" data-widget-head={frame.widget.id}>
                <h2 className="min-w-0 truncate text-sm font-semibold">{title}</h2>
                <div className="flex shrink-0 items-center gap-2">
                    {link}
                    {home.editing ? null : (
                        <RowActionsButton ref={home.actionsControl(frame.widget.id)} label={`${name} actions`} onOpen={setMenu} />
                    )}
                </div>
            </PanelHead>
            {menu ? <ContextMenu anchor={menu} items={items} onClose={() => setMenu(null)} /> : null}
            {frame.settingsOpen ? <SettingsPanel choices={choices ?? {}} /> : null}
            {children}
        </Panel>
    );
}

/**
 * The ADR-0023 error band for a widget whose data failed: what failed, the detail,
 * and Retry. Never the widget's empty copy, which would say "nothing" where the
 * truth is "could not check".
 */
export function WidgetError({ what, error, onRetry }: {
    /** "cash flow", "bills". */
    what: string;
    error: unknown;
    onRetry: () => void;
}) {
    // The phone's Overview draws Retry as a 44px target.
    const phone = useContext(HomeContext)?.phone === true;
    return (
        <div role="alert" className="m-4 flex flex-wrap items-center justify-between gap-2 border border-state-danger/40 bg-state-danger-soft px-3 py-2 text-sm text-state-danger">
            <span>
                Couldn&apos;t load {what}. <span className="text-text-muted">{errorMessage(error, '')}</span>
            </span>
            {phone
                ? <PhoneTextButton onClick={onRetry}>Retry</PhoneTextButton>
                : <Button variant="link" size="xs" onClick={onRetry}>Retry</Button>}
        </div>
    );
}

/**
 * Catches a widget that throws while rendering, so one broken widget leaves the rest
 * of the home screen standing.
 */
export class WidgetBoundary extends Component<{ title: string; children: ReactNode }, { error: unknown }> {
    override state: { error: unknown } = { error: null };

    static getDerivedStateFromError(error: unknown) {
        return { error };
    }

    override render() {
        if (this.state.error === null) return this.props.children;
        return (
            <Panel className="@container/panel">
                <PanelHead><h2 className="text-sm font-semibold">{this.props.title}</h2></PanelHead>
                <WidgetError what={this.props.title.toLowerCase()} error={this.state.error} onRetry={() => this.setState({ error: null })} />
            </Panel>
        );
    }
}
