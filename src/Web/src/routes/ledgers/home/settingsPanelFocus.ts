/** What a Tab can reach: the controls a panel's first-focus choice looks through. */
export const TABBABLE = 'a[href], button, input, select, textarea, [tabindex]';

/**
 * Where focus goes when a widget's settings open: the panel's first control a Tab would
 * reach, unless that is a picker, whose list opens on focus: then the panel itself, and the
 * next Tab reaches it. Null while the panel is not on the page. The one choice both the
 * desktop page (HomePage's `focusElement`) and the phone page (`PhoneWidgetPanel`) make.
 *
 * Its own module, not `SettingsPanel.tsx`: a file that draws a component exports nothing else
 * (react-refresh/only-export-components).
 */
export function settingsPanelFocusTarget(widgetId: string): HTMLElement | null {
    const panel = document.querySelector<HTMLElement>(`[data-widget-settings="${widgetId}"]`);
    if (!panel) return null;
    const first = Array.from(panel.querySelectorAll<HTMLElement>(TABBABLE))
        .find((el) => el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled);
    return first && first.getAttribute('role') !== 'combobox' ? first : panel;
}
