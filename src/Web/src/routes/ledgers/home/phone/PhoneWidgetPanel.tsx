import { forwardRef, useEffect, useRef, useState, type ReactNode } from 'react';

import type { ContextMenuItem } from '@/components/ui/ContextMenu';
import { Panel, PanelHead } from '@/components/ui/Panel';
import { cn } from '@/lib/cn';

import { ActionsSheet } from '../../phone/ActionsSheet';
import { widgetDomId, useHome, useWidgetFrame } from '../homeContext';
import { hasSettings, type ChoiceOption } from '../dashboardCatalog';
// The settings panel draws itself at touch size under `home.phone`. It has its own file so this
// one and WidgetPanel (which imports this file for its phone branch) do not import each other.
import { SettingsPanel } from '../SettingsPanel';
import { settingsPanelFocusTarget } from '../settingsPanelFocus';

/** The 44px kebab: the desktop's vertical dots (`RowActionsButton`) at a touch target. */
export const PhoneKebab = forwardRef<HTMLButtonElement, { label: string; onOpen: () => void; className?: string }>(function PhoneKebab({ label, onOpen, className }, ref) {
    return (
        <button
            ref={ref}
            type="button"
            aria-label={label}
            aria-haspopup="dialog"
            onClick={(e) => {
                e.stopPropagation();
                onOpen();
            }}
            className={cn(
                'inline-flex size-control-44px shrink-0 items-center justify-center rounded text-text-muted hover:bg-surface-hover hover:text-text',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                className,
            )}
        >
            <svg width={14} height={14} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                <circle cx="8" cy="3" r="1.4" />
                <circle cx="8" cy="8" r="1.4" />
                <circle cx="8" cy="13" r="1.4" />
            </svg>
        </button>
    );
});

/** A kebab and the sheet it opens: `items` are the desktop menu's, in its words and order. */
export const KebabSheet = forwardRef<HTMLButtonElement, {
    label: string;
    title: string;
    items: readonly ContextMenuItem[];
    className?: string;
}>(function KebabSheet({ label, title, items, className }, ref) {
    const [open, setOpen] = useState(false);
    return (
        <>
            <PhoneKebab ref={ref} label={label} onOpen={() => setOpen(true)} className={className} />
            {open ? <ActionsSheet title={title} items={items} onClose={() => setOpen(false)} /> : null}
        </>
    );
});

/**
 * The phone's shell for a home widget: the desktop's panel (an `<h2>` title, the link to the page
 * behind it, a vertical-dots kebab) with a 44px kebab that opens an actions sheet instead of the
 * desktop's popover menu. The sheet carries the desktop menu's items in its words and order
 * (ADR-0134 H1): Settings… (a widget that has settings), Hide and Move to other column. Customise
 * layout… is not drawn on a phone (ADR-0134 C14), so the sheet does not carry it.
 *
 * While the widget's settings are open (the sheet's Settings…) the panel draws the settings panel
 * under the head, whichever component draws the widget: a widget with settings needs nothing more
 * than this panel. `choices` are the options of a setting that is the widget's own data (Cash
 * ahead's accounts), as `WidgetPanel` takes them.
 */
export function PhoneWidgetPanel({ title, link, choices, children }: {
    title: ReactNode;
    link?: ReactNode;
    choices?: Readonly<Record<string, readonly ChoiceOption[]>>;
    children: ReactNode;
}) {
    const home = useHome();
    const frame = useWidgetFrame();
    const [menuOpen, setMenuOpen] = useState(false);
    const name = home.titleOf(frame.widget);

    // Focus goes into the settings panel as it opens, as the desktop page moves it: the actions
    // sheet that opened it is closing and holds focus no longer. When it closes (Cancel, Save,
    // Escape) the panel held focus and is going, so focus goes back to this widget's actions
    // button, as the desktop's does. Only the opening and the closing move focus: a widget that
    // mounts with its panel already open (it moved to the other column) takes none.
    const kebabRef = useRef<HTMLButtonElement | null>(null);
    const settingsWereOpen = useRef(frame.settingsOpen);
    useEffect(() => {
        if (frame.settingsOpen && !settingsWereOpen.current) settingsPanelFocusTarget(frame.widget.id)?.focus();
        if (!frame.settingsOpen && settingsWereOpen.current) kebabRef.current?.focus();
        settingsWereOpen.current = frame.settingsOpen;
    }, [frame.settingsOpen, frame.widget.id]);

    const items: ContextMenuItem[] = [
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
    ];

    return (
        <Panel id={widgetDomId(frame.widget.id)} tabIndex={-1} className="@container/panel focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
            <PanelHead className="min-h-control-44px gap-3 py-0 pr-2" data-widget-head={frame.widget.id}>
                {/* The title wraps rather than truncates: "Bills & income" keeps its name and the
                    horizon goes to a second line. */}
                <h2 className="min-w-0 py-1 text-sm font-semibold">{title}</h2>
                {/* The widget's link to the page behind it is the desktop's own text link; here
                    it is a 44px target. */}
                <div className="flex shrink-0 items-center gap-1 [&_a]:flex [&_a]:min-h-control-44px [&_a]:items-center">
                    {link}
                    <PhoneKebab ref={kebabRef} label={`${name} actions`} onOpen={() => setMenuOpen(true)} />
                </div>
            </PanelHead>
            {menuOpen ? <ActionsSheet title={name} items={items} onClose={() => setMenuOpen(false)} /> : null}
            {frame.settingsOpen ? <SettingsPanel choices={choices ?? {}} /> : null}
            {children}
        </Panel>
    );
}
