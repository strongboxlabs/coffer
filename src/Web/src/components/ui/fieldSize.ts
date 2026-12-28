import { createContext, useContext } from 'react';

/**
 * Extra classes for an editor field's control box, from the layout around it.
 *
 * The editors' fields are 28px everywhere: the register's rows set that height.
 * Their dialog layout grows them to touch size when the dialog is narrow, and a
 * field cannot tell which layout it is in, so the layout says it here and each
 * field appends what it gets to its own control's classes. Empty by default, so
 * a field outside such a layout is unchanged.
 *
 * Classes, not a size name, because the switch is a container query on the
 * dialog (`@container/dialog`, components/ui/EditorDialog.tsx): only a class can
 * carry one, and the field must not need to know the container's name.
 */
export const FieldSizeContext = createContext<string>('');

/** The field size of a field outside any sizing layout: what a dialog opened from one resets to. */
export const NO_FIELD_SIZE = '';

/** The classes the surrounding layout asks this field's control box to add. */
export function useFieldSizeClass(): string {
    return useContext(FieldSizeContext);
}

/**
 * Touch size in a narrow editor dialog: 40px fields with 14px text, as the
 * dialogs' phone layout draws them. Overrides under the container query only,
 * so the 28px base stays the size in a wide dialog.
 */
export const NARROW_DIALOG_FIELD = '@max-3xl/dialog:h-control-40px @max-3xl/dialog:text-sm';

/**
 * The text a layout asks an editor field's caption, hint and error lines to take, as classes
 * beside the control's (`FieldSizeContext`). The editors' captions are 10px capitals and
 * their hints and errors 10 and 11px, which a desktop register row needs and a phone cannot
 * read: its sheet supplies 13px text here. Empty by default, so a field outside
 * such a layout is unchanged.
 */
export interface FieldTextClasses {
    /** Added to a field's caption (`FieldLabel`). */
    label: string;
    /** Added to a field's hint and error lines. */
    note: string;
    /** Added to a money field's currency symbol, so it is the size of the figure beside it:
     *  the symbol is 12px beside a 12px figure, and a phone sheet's figure is 16px. */
    symbol: string;
}

/** The text classes of a field outside any sizing layout. */
export const NO_FIELD_TEXT: FieldTextClasses = { label: '', note: '', symbol: '' };

export const FieldTextContext = createContext<FieldTextClasses>(NO_FIELD_TEXT);

/** The classes the surrounding layout asks this field's caption, hint and error to add. */
export function useFieldText(): FieldTextClasses {
    return useContext(FieldTextContext);
}

/** The phone sheet's control box: 48px tall, 16px text (a smaller size makes iOS zoom on focus). */
export const PHONE_FIELD = 'h-control-48px px-3 text-base';

/** A caption's case and tracking: small capitals, spaced. Every caption keeps them at any size. */
export const CAPTION_CASE_CLASS = 'uppercase tracking-wider';

/** The editors' field caption: the desktop's 10px capitals (`FieldLabel` draws it). */
export const FIELD_LABEL_CLASS =
    'text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted';

/** A field's error line: the desktop's 11px, in the error colour. */
export const FIELD_ERROR_CLASS = 'text-[0.6875rem] leading-tight text-state-danger';

/**
 * A figure and the key that leads it (the phone's sign key) drawn as one field: the pair takes the
 * focus ring while the figure has the focus, and the figure draws none of its own.
 */
export const LEADING_PAIR_CLASS =
    'flex items-stretch rounded has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-accent';

/**
 * A value shown and not editable (an account's Type, a category's Kind and Parent) on a phone: a
 * grey-filled field with the value at full strength. The field stays natively disabled, so a
 * dimmed box with half-strength text, which reads as a placeholder, is replaced here (appended to
 * an `Input`, which merges it over its own fill and its disabled dimming).
 */
export const READ_ONLY_VALUE_CLASS = 'bg-surface-muted text-text disabled:opacity-100';

/** A field's hint line: the desktop's 10px, sentence case, in the subtle colour. */
export const FIELD_HINT_CLASS = 'text-[0.625rem] leading-tight text-text-subtle';

/** The phone sheet's captions, hints and errors: 13px, for a thumb's reading distance; a caption keeps
 *  the desktop's capitals and tracking at that size, and a money field's symbol takes its figure's 16px. */
export const PHONE_FIELD_TEXT: FieldTextClasses = {
    label: 'text-[0.8125rem] leading-4',
    note: 'text-[0.8125rem] leading-[1.3]',
    symbol: 'text-base',
};
