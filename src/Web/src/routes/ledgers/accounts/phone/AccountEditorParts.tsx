import { useId, type InputHTMLAttributes, type ReactNode } from 'react';

import { FieldLabel } from '@/components/ui/FieldLabel';
import {
    FIELD_HINT_CLASS, FIELD_LABEL_CLASS, LEADING_PAIR_CLASS, READ_ONLY_VALUE_CLASS, useFieldSizeClass, useFieldText,
} from '@/components/ui/fieldSize';
import { Input } from '@/components/ui/Input';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { pendingTextProps } from '@/components/ui/pending';
import { cn } from '@/lib/cn';

import { ClearableCaption } from '../../phone/ClearableCaption';
import { PickerRow } from '../../register/investment/phone/editor/PickerRow';
import { SignKey } from '../../register/investment/phone/editor/SignKey';
import { signedTextFigure, type SignedTextPatch } from '../../register/investment/phone/editor/useSignedFigure';

// The small parts the account editor's phone sections are drawn from (ADR-0135, the account editor sheet): a captioned
// section, a text field, a hint line, a picker row that may be emptied, and the money fields.
// Each takes the phone's field scope from the frame it is drawn in (`EditorSheetFrame`), so a field
// is 48px at 16px text and a note 13px, with no size of its own.

/** One section of the sheet under its caption, a rule above it when something precedes it. */
export function EditorSection({
    caption, bordered = false, children,
}: {
    caption: string;
    bordered?: boolean;
    children: ReactNode;
}) {
    const text = useFieldText();
    const headingId = useId();
    return (
        <section
            aria-labelledby={headingId}
            className={cn('flex min-w-0 flex-col gap-4', bordered && 'border-t border-border pt-4')}
        >
            <h3 id={headingId} className={cn(FIELD_LABEL_CLASS, text.label, 'text-text-subtle')}>
                {caption}
            </h3>
            {children}
        </section>
    );
}

/** A line of explanation under a control, at the phone's note size. */
export function NoteLine({ id, children, tone = 'muted' }: {
    id?: string;
    children: ReactNode;
    tone?: 'muted' | 'danger';
}) {
    const { note } = useFieldText();
    return (
        <p
            id={id}
            role={tone === 'danger' ? 'alert' : undefined}
            className={cn(
                FIELD_HINT_CLASS, note, 'text-text-muted',
                tone === 'danger' && 'text-state-danger',
            )}
        >
            {children}
        </p>
    );
}

/** A captioned single-line text field, with an optional hint under it. */
export function TextField({
    label, value, onChange, hint, pending, readOnly = false, ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'id' | 'readOnly'> & {
    label: string;
    value: string;
    onChange: (next: string) => void;
    hint?: string;
    pending?: boolean;
    /** Shown, not editable (a type or kind fixed at creation): a grey-filled field, the value at full strength, never focused. */
    readOnly?: boolean;
}) {
    const id = useId();
    const hintId = useId();
    return (
        <div className="flex min-w-0 flex-col gap-1.5">
            <FieldLabel htmlFor={id}>{label}</FieldLabel>
            {readOnly ? (
                <Input
                    id={id}
                    value={value}
                    readOnly
                    disabled
                    aria-describedby={hint !== undefined ? hintId : undefined}
                    className={READ_ONLY_VALUE_CLASS}
                    {...rest}
                />
            ) : (
                <Input
                    id={id}
                    value={value}
                    pending={pending}
                    aria-describedby={hint !== undefined ? hintId : undefined}
                    onChange={(e) => onChange(e.target.value)}
                    {...rest}
                />
            )}
            {hint !== undefined ? <NoteLine id={hintId}>{hint}</NoteLine> : null}
        </div>
    );
}

/** A captioned multi-line field at the phone's size. */
export function TextAreaField({
    label, value, onChange, placeholder, pending,
}: {
    label: string;
    value: string;
    onChange: (next: string) => void;
    placeholder?: string;
    pending?: boolean;
}) {
    const id = useId();
    return (
        <div className="flex min-w-0 flex-col gap-1.5">
            <FieldLabel htmlFor={id}>{label}</FieldLabel>
            <textarea
                id={id}
                value={value}
                rows={3}
                placeholder={placeholder}
                onChange={(e) => onChange(e.target.value)}
                {...pendingTextProps<HTMLTextAreaElement>(pending)}
                className={cn(
                    'flex min-h-control-48px w-full resize-none rounded-md border border-border bg-surface px-3 py-2 text-base text-text',
                    'placeholder:text-text-subtle',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-accent',
                    'aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
                )}
            />
        </div>
    );
}

/**
 * A picker row (the field's caption, then a 48px row that opens the choice sheet) with a "Clear"
 * at the end of the caption's line while something is picked: the desktop's pickers carry their own
 * clear, a sheet's row cannot, and an optional category or account must be able to go back to none.
 */
export function OptionalPickerRow({
    label, value, placeholder, pending, onOpen, onClear, hint,
}: {
    label: string;
    value: string | null;
    placeholder: string;
    pending: boolean;
    onOpen: () => void;
    /** Absent for a row that is not optional. */
    onClear?: () => void;
    hint?: string;
}) {
    const hintId = useId();
    const rowId = useId();
    return (
        <div className="flex min-w-0 flex-col gap-1">
            <PickerRow
                label={label}
                caption={(
                    <ClearableCaption
                        htmlFor={rowId}
                        clearLabel={`Clear ${label}`}
                        onClear={value !== null ? onClear : undefined}
                        pending={pending}
                    >
                        {label}
                    </ClearableCaption>
                )}
                id={rowId}
                value={value}
                placeholder={placeholder}
                pending={pending}
                onOpen={onOpen}
                describedBy={hint !== undefined ? hintId : undefined}
            />
            {hint !== undefined ? <NoteLine id={hintId}>{hint}</NoteLine> : null}
        </div>
    );
}

/** The classes of a money field's box: 48px at 16px text, the figure right-aligned in the mono face. */
function useMoneyClass(extra?: string): string {
    const sizeClass = useFieldSizeClass();
    return cn(
        'w-full rounded-md border border-border bg-surface text-right font-mono tabular-nums text-text',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
        'aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
        sizeClass,
        extra,
    );
}

/** A captioned money field in its currency, with no sign key (a figure that is never negative). */
export function MoneyField({
    label, ariaLabel, currency, value, onChange, pending,
}: {
    label: string;
    /** Names the field when its caption is drawn elsewhere (the fixed payment's). */
    ariaLabel?: string;
    currency: string;
    value: string;
    onChange: (next: string) => void;
    pending?: boolean;
}) {
    const id = useId();
    const boxClass = useMoneyClass();
    return (
        <div className="flex min-w-0 flex-col gap-1.5">
            {label !== '' ? <FieldLabel htmlFor={id}>{label}</FieldLabel> : null}
            <MoneyInput
                id={id}
                aria-label={ariaLabel}
                currency={currency}
                value={value}
                pending={pending}
                onValueChange={onChange}
                className={boxClass}
            />
        </div>
    );
}

/**
 * The opening balance: a money field whose sign key sits at its left edge, as the register's Amount
 * has (the phone's decimal keypad has no minus). The account's one signed text is `value`; the
 * box shows its size and the key owns the sign. A blank or zero figure keeps the sign last chosen
 * (`blankPositive`), and the sheet starts it positive, as the desktop's "0" is.
 */
export function SignedMoneyField({
    label, currency, value, blankPositive, onPatch, pending,
}: {
    label: string;
    currency: string;
    value: string;
    blankPositive: boolean;
    onPatch: (patch: SignedTextPatch) => void;
    pending?: boolean;
}) {
    const id = useId();
    const boxClass = useMoneyClass('rounded-l-none border-l-0');
    const signed = signedTextFigure({ amount: value, blankPositive }, onPatch);
    return (
        <div className="flex min-w-0 flex-col gap-1.5">
            <FieldLabel htmlFor={id}>{label}</FieldLabel>
            <div className={LEADING_PAIR_CLASS}>
                <SignKey
                    label={label}
                    negative={signed.negative}
                    onFlip={signed.flip}
                    pending={pending === true}
                    invalid={false}
                />
                <MoneyInput
                    id={id}
                    currency={currency}
                    value={signed.magnitude}
                    pending={pending}
                    onValueChange={signed.onType}
                    wrapperClassName="min-w-0 flex-1"
                    className={boxClass}
                />
            </div>
        </div>
    );
}
