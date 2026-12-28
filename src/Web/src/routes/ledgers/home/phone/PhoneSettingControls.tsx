import { useState } from 'react';

import { SegmentedControl } from '@/components/ui/SegmentedControl';

import { PickerRow } from '../../register/investment/phone/editor/PickerRow';
import type { ChoiceOption } from '../dashboardCatalog';
import { PhoneChoiceSheet } from './PhoneChoiceSheet';
import { fitsSegmentedBar } from './phoneChoiceFit';
import { PHONE_SETTING_LABEL } from './phoneSettingLabel';

// The controls a widget's settings panel is drawn with on the phone Overview: no control under
// 44px (ADR-0134 divergence 3) and no popover picker (ADR-0134, "Questions answered while
// building": the Overview's widget settings). The panel's own logic is the desktop's; only these
// controls differ.

// The phone's field sizing for the controls inside now lives with the other cross-page phone
// pieces (ADR-0135, shared phone pieces); it is re-exported so every importer and test is unchanged.
export { PhoneFieldScope } from '../../phone/PhoneFieldScope';

/**
 * A choice setting: the touch bar when the labels fit one row, else a picker row that opens a
 * sheet. The control works in strings; the stored value keeps its type (`onChange` gets the
 * option's own value).
 */
export function PhoneChoiceSetting({ label, options, value, onChange }: {
    label: string;
    options: readonly ChoiceOption[];
    value: string;
    onChange: (value: ChoiceOption['value']) => void;
}) {
    const [open, setOpen] = useState(false);
    const strings = options.map((o) => ({ value: String(o.value), label: o.label }));
    const pick = (v: string) => onChange(options.find((o) => String(o.value) === v)?.value as ChoiceOption['value']);

    if (fitsSegmentedBar(options)) {
        return (
            <div className="flex flex-col gap-1.5">
                <span className={PHONE_SETTING_LABEL}>{label}</span>
                <SegmentedControl label={label} size="touch" options={strings} value={value} onChange={pick} className="flex w-full" />
            </div>
        );
    }
    return (
        <>
            <PickerRow
                label={label}
                value={strings.find((o) => o.value === value)?.label ?? null}
                placeholder=""
                pending={false}
                onOpen={() => setOpen(true)}
            />
            {open ? (
                <PhoneChoiceSheet
                    title={label}
                    options={strings}
                    value={value}
                    onPick={(v) => {
                        pick(v);
                        setOpen(false);
                    }}
                    onClose={() => setOpen(false)}
                />
            ) : null}
        </>
    );
}

/**
 * The account a widget shows, or none (Cash ahead's chart): a picker row naming the choice and a
 * sheet of the accounts the widget offers, with the none option first.
 */
export function PhoneAccountSetting({ label, noneLabel, options, value, onChange }: {
    label: string;
    noneLabel: string;
    options: readonly ChoiceOption[];
    value: string;
    onChange: (id: string | null) => void;
}) {
    const [open, setOpen] = useState(false);
    const all = [{ value: '', label: noneLabel }, ...options.map((o) => ({ value: String(o.value), label: o.label }))];
    return (
        <>
            <PickerRow
                label={label}
                value={all.find((o) => o.value === value)?.label ?? noneLabel}
                placeholder=""
                pending={false}
                onOpen={() => setOpen(true)}
            />
            {open ? (
                <PhoneChoiceSheet
                    title={label}
                    options={all}
                    value={value}
                    onPick={(v) => {
                        onChange(v === '' ? null : v);
                        setOpen(false);
                    }}
                    onClose={() => setOpen(false)}
                />
            ) : null}
        </>
    );
}
