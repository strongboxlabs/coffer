import { useId } from 'react';

import { NotesFieldCaption } from '../../../../bank-edit/fields/NotesFieldCaption';
import { TagLine } from '@/components/tags/TagLine';
import { EMPTY_PLACEHOLDER } from '@/components/tags/TagSelect';
import {
    FIELD_HINT_CLASS, PHONE_FIELD_TEXT, useFieldSizeClass, useFieldText,
} from '@/components/ui/fieldSize';
import { usePendingButtonProps } from '@/components/ui/pending';
import { cn } from '@/lib/cn';

import { FeeFieldFrame } from '../../../../investment-edit/fields/FeeField';
import { FEE_CATEGORY_PLACEHOLDER } from '../../../../investment-edit/fields/pickerEligibility';
import { tagLimitSentence } from '../../../../investment-edit/validation';
import { PickerChevron, PickerRow } from './PickerRow';

/** A line above a Fee control that names it. It is the desktop's hint line (sentence case, subtle)
 *  at the phone's 13px, not a field caption: the field's caption is "Fee (optional)", and these two
 *  lines name its halves, which the desktop names only in the controls' own labels. */
const FEE_CAPTION = cn(FIELD_HINT_CLASS, PHONE_FIELD_TEXT.note, 'leading-4');

/** The fee amount's width on a phone: a column of the grid below it (`w-fixed-128px`). */
const FEE_AMOUNT_COLUMN = 'var(--spacing-fixed-128px)';

/**
 * Fee on a phone: the desktop's Fee pair (`FeeFieldFrame`: its caption, the amount, the paired
 * rule's one error and the hint shown only while there is none) with a row that opens the Fee
 * category sheet in place of the picker, and the amount in a 128px column beside it.
 */
export function FeeRow({
    category, currency, amount, onChangeAmount, error, hint, pending, onOpen,
}: {
    /** The picked fee category as text, null while none. */
    category: string | null;
    currency: string | null;
    amount: number | null;
    onChangeAmount: (next: number | null) => void;
    error: string | null;
    hint: string | null;
    pending: boolean;
    onOpen: () => void;
}) {
    const categoryId = useId();
    const sizeClass = useFieldSizeClass();
    const pendingProps = usePendingButtonProps();
    return (
        <FeeFieldFrame
            categoryControl={(
                <div className="flex min-w-0 flex-col gap-1">
                    <span aria-hidden className={FEE_CAPTION}>Fee category</span>
                    <button
                        id={categoryId}
                        type="button"
                        aria-haspopup="dialog"
                        {...pendingProps(pending, onOpen)}
                        className={cn(
                            'flex w-full min-w-0 items-center justify-between gap-2.5 rounded border border-border bg-surface px-2 text-left text-xs',
                            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                            'aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
                            sizeClass,
                        )}
                    >
                        <span className="sr-only">Fee category: </span>
                        <span className={cn('min-w-0 truncate', category === null && 'text-text-subtle')}>
                            {category ?? FEE_CATEGORY_PLACEHOLDER}
                        </span>
                        <PickerChevron />
                    </button>
                </div>
            )}
            amountCaption={<span aria-hidden className={FEE_CAPTION}>Fee amount</span>}
            rowClassName="grid items-start gap-3"
            rowStyle={{ gridTemplateColumns: `minmax(0, 1fr) ${FEE_AMOUNT_COLUMN}` }}
            amountWrapperClassName="min-w-0"
            amountClassName="w-full"
            currency={currency}
            amount={amount}
            onChangeAmount={onChangeAmount}
            error={error}
            hint={hint}
            pending={pending}
        />
    );
}

/**
 * Tags on a phone: the caption that says whose tags are shown (`NotesFieldCaption`), then a
 * row that opens the Tags sheet and shows the tags as the desktop's line does (`TagLine`),
 * the other side's greyed while this side inherits them. The over-limit sentence is the
 * editor's.
 */
export function TagsRow({
    tags, placeholderTags, inheritedFrom, inheriting, withinLimit, pending, onOpen,
}: {
    tags: readonly string[];
    placeholderTags: readonly string[] | undefined;
    inheritedFrom: string | null;
    inheriting: boolean;
    withinLimit: boolean;
    pending: boolean;
    onOpen: () => void;
}) {
    const tagsId = useId();
    const fromId = useId();
    const { note } = useFieldText();
    const shown = tags.length > 0 ? tags : placeholderTags ?? [];
    return (
        <div className="flex min-w-0 flex-col gap-1 text-xs">
            <PickerRow
                label="Tags"
                id={tagsId}
                caption={(
                    <NotesFieldCaption
                        htmlFor={tagsId}
                        fromId={fromId}
                        label="Tags"
                        otherSide={inheritedFrom}
                        inheriting={inheriting}
                    />
                )}
                value={shown.length > 0 ? shown.join(', ') : null}
                valueNode={shown.length > 0 ? (
                    <TagLine
                        tags={shown}
                        size="phone"
                        ownTone="text"
                        inherited={inheriting ? { from: inheritedFrom } : false}
                    />
                ) : undefined}
                placeholder={EMPTY_PLACEHOLDER}
                pending={pending}
                onOpen={onOpen}
                describedBy={inheriting ? fromId : undefined}
            />
            {!withinLimit ? (
                <p role="alert" className={cn('text-[0.6875rem] text-state-danger', note)}>
                    {tagLimitSentence()}
                </p>
            ) : null}
        </div>
    );
}
