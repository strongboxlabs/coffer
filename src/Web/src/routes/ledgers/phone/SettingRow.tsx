import type { ReactNode } from 'react';

import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';

import { PHONE_SETTING_LABEL } from '../home/phone/phoneSettingLabel';

/**
 * A setting on a phone: its label over a control 48px tall (an `Input` under `PhoneFieldScope`, a
 * picker row, a select), with the desktop's hint and error lines under it at 13px. The label is the
 * desktop's word at the note size; a field caption in capitals is `FieldLabel`'s, not this.
 *
 * The label is tied to the control: give `htmlFor` the control's id, or leave it out and the control
 * is drawn inside the label, which names an input, a select or a button.
 */
export function SettingRow({
    label,
    htmlFor,
    hint,
    error,
    children,
}: {
    label: ReactNode;
    htmlFor?: string;
    hint?: ReactNode;
    error?: ReactNode;
    children: ReactNode;
}) {
    return (
        <div className="flex flex-col gap-1.5">
            {htmlFor !== undefined ? (
                <>
                    <label htmlFor={htmlFor} className={PHONE_SETTING_LABEL}>{label}</label>
                    {children}
                </>
            ) : (
                <label className="flex flex-col gap-1.5">
                    <span className={PHONE_SETTING_LABEL}>{label}</span>
                    {children}
                </label>
            )}
            {hint !== undefined && hint !== null ? (
                <p className={cn('text-text-subtle', PHONE_FIELD_TEXT.note)}>{hint}</p>
            ) : null}
            {error !== undefined && error !== null ? (
                <p className={cn('text-state-danger', PHONE_FIELD_TEXT.note)}>{error}</p>
            ) : null}
        </div>
    );
}
