import { useCallback, useEffect, useMemo, useState } from 'react';

import { catalogEntry, parseReportTileId } from '../dashboardCatalog';
import { columnWidgets, defaultLayout, type Layout, type LayoutWidget, type WidgetSettings } from '../dashboardLayout';
import type { HomeContextValue } from '../homeContext';
import { resolveTile, useSavedReports } from '../reportTiles';
import { moved, useLayout, withWidget } from '../useLayout';

/**
 * What the phone's Overview gives its widgets: the same `HomeContext` the desktop page builds
 * (so every widget reads the page the one way), over the same stored layout, with the parts
 * the phone does not have switched off. There is no Customise on a phone (ADR-0134 C14), so the
 * page is never editing and `customise` goes nowhere; a widget's head menu still offers its
 * Settings, Hide and Move to other column (ADR-0134 H1), and each saves at once, as it does on the
 * desktop outside Customise. `phone` tells a widget to draw its compact forms whatever the
 * panel's width (ADR-0134 H6).
 *
 * @returns The context value and the layout the page draws: the stored one, or the default
 * when the stored one could not be read, read-only then.
 */
export function useHomePhoneContext(input: {
    ledgerId: string;
    today: string;
    canEdit: boolean;
    isOwner: boolean;
}) {
    const { ledgerId, today, canEdit, isOwner } = input;
    const prefs = useLayout(ledgerId);
    const layout = prefs.layout;
    // What the columns draw: the default, read-only, when the stored layout failed.
    const drawn: Layout = useMemo(() => (prefs.query.isError ? defaultLayout() : layout), [prefs.query.isError, layout]);
    const budgetWindowMonths = Number(drawn.widgets.find((w) => w.key === 'budget-pace')?.settings.windowMonths ?? 3);

    // Each open settings panel's draft, by widget id (the desktop page holds them for the
    // same reason: a widget moved to the other column mounts afresh).
    const [panels, setPanels] = useState<Readonly<Record<string, WidgetSettings>>>({});
    useEffect(() => {
        const shown = new Set(drawn.widgets.filter((w) => w.visible).map((w) => w.id));
        setPanels((p) => (Object.keys(p).every((id) => shown.has(id)) ? p : Object.fromEntries(Object.entries(p).filter(([id]) => shown.has(id)))));
    }, [drawn]);

    const savedTiles = layout.widgets.some((w) => w.key === 'report' && parseReportTileId(w.id)?.kind === 'saved');
    const saved = useSavedReports(ledgerId, savedTiles);
    const titleOf = useCallback((w: LayoutWidget): string => {
        if (w.key !== 'report') return catalogEntry(w.key)!.title;
        const tile = resolveTile(w.id, saved.data);
        return tile.state === 'found' ? tile.report.name : catalogEntry('report')!.title;
    }, [saved.data]);

    const change = (next: (current: Layout) => Layout) => {
        if (prefs.writable) prefs.save.mutate(next(prefs.layout));
    };
    const saveSettings = (id: string, settings: WidgetSettings) => change((l) => withWidget(l, id, (w) => ({ ...w, settings })));
    const otherColumn = (id: string) => (layout.widgets.find((w) => w.id === id)?.column === 'main' ? 'side' : 'main');
    const noRef = useCallback(() => () => {}, []);

    const context: HomeContextValue = {
        ledgerId,
        today,
        canEdit,
        isOwner,
        phone: true,
        editing: false,
        layoutSaving: false,
        layoutWritable: prefs.writable,
        budgetWindowMonths,
        hide: (id) => change((l) => withWidget(l, id, (w) => ({ ...w, visible: false }))),
        remove: () => {},
        titleOf,
        // No focus hand-off targets: a hidden widget's actions sheet has closed before it goes.
        actionsControl: noRef,
        hideControl: noRef,
        moveToOtherColumn: (id) => change((l) => moved(l, id, { column: otherColumn(id) })),
        customise: () => {},
        saveSettings,
        panelDraft: (id) => panels[id] ?? null,
        openSettings: (id) => {
            const w = drawn.widgets.find((x) => x.id === id);
            if (w) setPanels((p) => ({ ...p, [id]: w.settings }));
        },
        setPanelDraft: (id, settings) => setPanels((p) => (id in p ? { ...p, [id]: settings } : p)),
        closeSettings: (id, apply) => {
            const kept = panels[id];
            if (apply && kept) saveSettings(id, kept);
            setPanels((p) => Object.fromEntries(Object.entries(p).filter(([x]) => x !== id)));
        },
    };

    return {
        prefs,
        context,
        drawn,
        /** The widgets one column, main then side, visible only (`dashboardLayout.columnWidgets`). */
        widgets: [...columnWidgets(drawn, 'main'), ...columnWidgets(drawn, 'side')],
    };
}
