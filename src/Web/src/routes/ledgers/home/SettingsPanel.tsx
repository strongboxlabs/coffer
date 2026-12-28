import { useRef, type RefObject } from 'react';

import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { cn } from '@/lib/cn';

import { AccountSetting } from './AccountSetting';
import { CategoriesSetting } from './CategoriesSetting';
import { catalogEntry, type ChoiceOption, type SettingSpec } from './dashboardCatalog';
import { defaultSettings } from './dashboardLayout';
import { useHome, useWidgetFrame } from './homeContext';
import { PhoneChoiceSetting, PhoneFieldScope } from './phone/PhoneSettingControls';
import { PhoneTextButton } from './phone/phoneParts';
import { PHONE_SETTING_LABEL } from './phone/phoneSettingLabel';

/**
 * The inline settings panel under the head. Every control changes the widget below
 * at once, so no setting is invisible; Save (or Apply, while the layout is being
 * edited) keeps it, Cancel puts it back. Escape is its Cancel and goes no further,
 * so it never reaches the page's own Escape, which would discard the whole edit.
 * The page moves focus in when it opens, and takes it when it closes.
 *
 * On the phone's Overview (`home.phone`) the same panel is drawn at touch size (ADR-0134 divergence 3):
 * Reset, Cancel and Save are 44px and 48px targets, a choice is the touch bar (or a picker row
 * when its labels would not fit), a checkbox is a 44px row, and the category and account settings
 * are picker rows that open sheets in place of the desktop's popovers.
 */
export function SettingsPanel({ choices }: { choices: Readonly<Record<string, readonly ChoiceOption[]>> }) {
    const home = useHome();
    const frame = useWidgetFrame();
    const panelRef = useRef<HTMLDivElement | null>(null);
    const phone = home.phone === true;
    const entry = catalogEntry(frame.widget.key)!;
    const set = (name: string, value: unknown) =>
        frame.setDraft({ ...frame.settings, [name]: value as never });
    // A widget whose subject is a list of categories shows nothing without one, so
    // there is nothing to keep until one is chosen.
    const incomplete = Object.entries(entry.settings).some(([name, spec]) =>
        spec.kind === 'categories' && !(Array.isArray(frame.settings[name]) && (frame.settings[name] as string[]).length > 0));

    const controls = (
        <>
            {Object.entries(entry.settings).map(([name, spec]) => (
                <SettingControl key={name} spec={spec} value={frame.settings[name]} onChange={(v) => set(name, v)} panel={panelRef}
                    choices={choices[name] ?? []} />
            ))}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                {phone ? (
                    <PhoneTextButton onClick={() => frame.setDraft(defaultSettings(frame.widget.key))}>Reset this widget</PhoneTextButton>
                ) : (
                    <Button variant="link" size="xs" onClick={() => frame.setDraft(defaultSettings(frame.widget.key))}>
                        Reset this widget
                    </Button>
                )}
                <div className="flex items-center gap-2">
                    <Button variant="ghost" size={phone ? 'touch' : 'sm'} onClick={() => frame.closeSettings(false)}>Cancel</Button>
                    {/* While Done saves the layout, Apply is pending: the save's success
                        clears the draft it would write into (ADR-0023 §L). */}
                    <Button size={phone ? 'touch' : 'sm'} onClick={() => frame.closeSettings(true)} disabled={incomplete}
                        pending={home.editing ? home.layoutSaving : undefined}>
                        {home.editing ? 'Apply' : 'Save'}
                    </Button>
                </div>
            </div>
        </>
    );

    return (
        <div
            ref={panelRef}
            tabIndex={-1}
            data-widget-settings={frame.widget.id}
            className="space-y-3 border-b border-border bg-surface-header px-4 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
            role="group"
            aria-label={`${home.titleOf(frame.widget)} settings`}
            onKeyDown={(e) => {
                // A control inside that used the key (a picker closing its list) keeps it.
                if (e.key !== 'Escape' || e.defaultPrevented) return;
                e.preventDefault();
                frame.closeSettings(false);
            }}
        >
            {phone ? <PhoneFieldScope>{controls}</PhoneFieldScope> : controls}
        </div>
    );
}

function SettingControl({ spec, value, onChange, panel, choices }: {
    spec: SettingSpec;
    value: unknown;
    onChange: (value: unknown) => void;
    /** The settings panel, where focus goes when a control in it takes itself away. */
    panel: RefObject<HTMLElement | null>;
    /** The widget's own options, for a setting whose options are its data. */
    choices: readonly ChoiceOption[];
}) {
    const phone = useHome().phone === true;
    // A checkbox is its label's target: a 44px row on the phone.
    const checkbox = phone ? { wrapperClassName: 'min-h-control-44px gap-3 text-base' } : {};
    if (spec.kind === 'boolean') {
        return <Checkbox label={spec.label} checked={value === true} onChange={(e) => onChange(e.target.checked)} {...checkbox} />;
    }
    if (spec.kind === 'categories') {
        return <CategoriesSetting label={spec.label} max={spec.max} value={value} onChange={onChange} panel={panel} />;
    }
    if (spec.kind === 'account') {
        return <AccountSetting label={spec.label} noneLabel={spec.noneLabel} options={choices} value={value} onChange={onChange} />;
    }
    if (spec.kind === 'set') {
        const chosen = Array.isArray(value) ? (value as string[]) : [];
        return (
            <fieldset className="space-y-1">
                <legend className={cn('mb-1', phone ? PHONE_SETTING_LABEL : 'text-xs font-medium text-text-muted')}>{spec.label}</legend>
                {spec.options.map((o) => {
                    const v = String(o.value);
                    const on = chosen.includes(v);
                    return (
                        <Checkbox
                            key={v}
                            label={o.label}
                            checked={on}
                            // The last one stays: a set showing nothing has no visible effect.
                            disabled={on && chosen.length === 1}
                            onChange={(e) => onChange(e.target.checked ? [...chosen, v] : chosen.filter((c) => c !== v))}
                            {...checkbox}
                        />
                    );
                })}
            </fieldset>
        );
    }
    // A choice: the control works in strings; the stored value keeps its type.
    if (phone) {
        return <PhoneChoiceSetting label={spec.label} options={spec.options} value={String(value)} onChange={onChange} />;
    }
    const options = spec.options.map((o) => ({ value: String(o.value), label: o.label }));
    return (
        <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-text-muted">{spec.label}</span>
            <SegmentedControl
                label={spec.label}
                size="md"
                options={options}
                value={String(value)}
                onChange={(v) => onChange(spec.options.find((o) => String(o.value) === v)?.value)}
            />
        </div>
    );
}
