import { PickerRow } from '../../register/investment/phone/editor/PickerRow';
import { PhoneChoiceSheet, type PhoneChoiceOption } from '../../home/phone/PhoneChoiceSheet';
import {
    EQUITY_SIZES, EQUITY_STYLES, FI_CREDITS, FI_DURATIONS, REGIONS, TAX_CHARACTERS, VEHICLE_TYPES,
    type ClassificationOption,
} from '../securityClassification';
import type { useEditSecurity } from '../useEditSecurity';

type SecurityEditor = ReturnType<typeof useEditSecurity>;

/** The classification choices Edit security opens a sheet for, one per desktop `<select>`. */
export type ClassificationPicker = 'vehicle' | 'region' | 'size' | 'style' | 'duration' | 'credit' | 'tax';

/** The words of "no value" in every list: the desktop's own, which a phone's sheet row must also say. */
const NONE_LABEL = '\u2014 None \u2014';

interface Binding {
    title: string;
    options: readonly ClassificationOption[];
    value: string;
    set: (next: string) => void;
}

/** What each picker row edits: its caption, its options and the editor's draft for it. */
function bindingOf(editor: SecurityEditor, picker: ClassificationPicker): Binding {
    switch (picker) {
        case 'vehicle': return { title: 'Vehicle', options: VEHICLE_TYPES, value: editor.vehicleType, set: editor.setVehicleType };
        case 'region': return { title: 'Region', options: REGIONS, value: editor.region, set: editor.setRegion };
        case 'size': return { title: 'Size', options: EQUITY_SIZES, value: editor.equitySize, set: editor.setEquitySize };
        case 'style': return { title: 'Style', options: EQUITY_STYLES, value: editor.equityStyle, set: editor.setEquityStyle };
        case 'duration': return { title: 'Duration', options: FI_DURATIONS, value: editor.fiDuration, set: editor.setFiDuration };
        case 'credit': return { title: 'Credit', options: FI_CREDITS, value: editor.fiCredit, set: editor.setFiCredit };
        case 'tax': return { title: 'Tax character', options: TAX_CHARACTERS, value: editor.taxCharacter, set: editor.setTaxCharacter };
    }
}

/**
 * Edit security's classification as picker rows (ADR-0135, the security edit sheet): Vehicle and
 * Region, then Size and Style for an equity security or Duration and Credit for a fixed-income one
 * (the desktop shows each pair only for its asset class), then Tax character. Each row opens a short
 * sheet of the same values in the same order as the desktop's `<select>`; the stored value is the
 * code, and "none" clears it. Every value is `useEditSecurity`'s.
 */
export function SecurityClassificationRows({ editor, assetClass, openPicker }: {
    editor: SecurityEditor;
    /** The form's asset class as it stands now, which decides the style pair. */
    assetClass: string;
    openPicker: (picker: ClassificationPicker) => void;
}) {
    const row = (picker: ClassificationPicker) => {
        const { title, options, value } = bindingOf(editor, picker);
        const label = options.find((o) => o.value === value)?.label ?? null;
        return (
            <PickerRow
                key={picker}
                label={title}
                value={label}
                placeholder={NONE_LABEL}
                pending={editor.isPending}
                onOpen={() => openPicker(picker)}
            />
        );
    };
    return (
        <>
            {row('vehicle')}
            {row('region')}
            {assetClass === 'equity' ? <>{row('size')}{row('style')}</> : null}
            {assetClass === 'fixed_income' ? <>{row('duration')}{row('credit')}</> : null}
            {row('tax')}
        </>
    );
}

/** The sheet of one classification's values, with "none" first; a pick sets the draft and closes it. */
export function SecurityClassificationSheet({ editor, picker, onClose }: {
    editor: SecurityEditor;
    picker: ClassificationPicker;
    onClose: () => void;
}) {
    const { title, options, value, set } = bindingOf(editor, picker);
    const choices: readonly PhoneChoiceOption[] = [{ value: '', label: NONE_LABEL }, ...options];
    return (
        <PhoneChoiceSheet
            title={title}
            options={choices}
            value={value}
            onPick={(next) => { set(next); onClose(); }}
            onClose={onClose}
        />
    );
}
