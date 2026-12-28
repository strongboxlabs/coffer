import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';

import { TagLine } from '@/components/tags/TagLine';
import { EMPTY_PLACEHOLDER } from '@/components/tags/TagSelect';
import { InheritedMarker } from '@/components/register/InheritedMarker';
import { FIELD_LABEL_CLASS, useFieldSizeClass, useFieldText } from '@/components/ui/fieldSize';
import { pendingTextProps } from '@/components/ui/pending';
import { cn } from '@/lib/cn';
import { fitTextareaHeight, refitOnWidthChange } from '@/lib/fitTextareaHeight';

import { NotesFieldCaption } from '../../../../bank-edit/fields/NotesFieldCaption';
import { tagLimitSentence } from '../../../../investment-edit/validation';
import { PickerRow } from '../../../investment/phone/editor/PickerRow';

/** The memo's tallest fit: four lines of 24 px text, 10 px padding above and below, 1 px borders. */
const MEMO_MAX_PX = 118;

/**
 * A Memo on a phone: a textarea, never an input (an input drops a stored line break from its
 * value, so the next keystroke saved the memo without it: bank-edit README choice 7). It grows with
 * its text, or its placeholder while empty, to four lines, then scrolls.
 *
 * `onReturn` decides what Return does. Given, Return calls it and types nothing (the transaction's
 * own memo presses Save, as Enter does on the desktop: ADR-0134 C4); absent, Return types a line
 * break, as the desktop's split-line memo does (ADR-0134 E1). A phone has no Shift+Enter, so a Memo that
 * saves on Return cannot take a typed line break: stored ones are kept.
 */
export function BankMemoField({
    label, value, onChange, onReturn, placeholder, inheritedFrom = null, inheriting = false, pending,
}: {
    label: string;
    value: string;
    onChange: (next: string) => void;
    onReturn?: () => void;
    /** The text of the empty field: the other side's memo while this side inherits it. */
    placeholder: string;
    inheritedFrom?: string | null;
    inheriting?: boolean;
    pending: boolean;
}) {
    const memoId = useId();
    const fromId = useId();
    const sizeClass = useFieldSizeClass();
    const ref = useRef<HTMLTextAreaElement | null>(null);
    useEffect(() => {
        if (ref.current !== null) fitTextareaHeight(ref.current, MEMO_MAX_PX);
    }, [value, placeholder, inheriting]);
    useEffect(() => {
        const el = ref.current;
        return el === null ? undefined : refitOnWidthChange(el, MEMO_MAX_PX);
    }, []);

    const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
        if (onReturn === undefined || e.key !== 'Enter' || e.shiftKey || e.defaultPrevented) return;
        e.preventDefault();
        onReturn();
    };

    return (
        <div className="flex min-w-0 flex-col gap-1 text-xs">
            <NotesFieldCaption
                htmlFor={memoId}
                fromId={fromId}
                label={label}
                otherSide={inheritedFrom}
                inheriting={inheriting}
            />
            <span className="relative block">
                {inheriting ? (
                    <InheritedMarker
                        from={inheritedFrom}
                        className="pointer-events-none absolute left-3 top-fixed-18px"
                    />
                ) : null}
                <textarea
                    id={memoId}
                    ref={ref}
                    rows={1}
                    enterKeyHint={onReturn === undefined ? 'enter' : 'done'}
                    value={value}
                    onChange={(e) => onChange(e.target.value)}
                    onKeyDown={onKeyDown}
                    aria-describedby={inheriting ? fromId : undefined}
                    placeholder={placeholder}
                    className={cn(
                        'block min-h-control-48px w-full resize-none overflow-y-auto rounded border border-border bg-surface py-2.5 pr-2 text-xs leading-6 placeholder:text-text-subtle',
                        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                        'aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
                        'pl-2',
                        sizeClass,
                        inheriting && 'pl-10',
                    )}
                    {...pendingTextProps<HTMLTextAreaElement>(pending)}
                />
            </span>
        </div>
    );
}

/**
 * Tags on a phone: the caption (which says whose tags are shown while this side inherits the
 * other's), then a row that opens the Tags sheet and shows the tags as the desktop's line does,
 * with their count. `label` is "Tags", or "Tags (whole transaction)" over a split's header.
 */
export function BankTagsRow({
    label, tags, placeholderTags, inheritedFrom = null, inheriting = false, withinLimit, pending, onOpen,
}: {
    label: string;
    tags: readonly string[];
    placeholderTags?: readonly string[];
    inheritedFrom?: string | null;
    inheriting?: boolean;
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
                label={label}
                id={tagsId}
                caption={(
                    <NotesFieldCaption
                        htmlFor={tagsId}
                        fromId={fromId}
                        label={label}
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

/** A caption over a block that is not one field (the Splits section's heading). */
export function SectionCaption({ children, id }: { children: ReactNode; id?: string }) {
    const text = useFieldText();
    // A heading, not a label: there is no one control for it to name.
    return <h3 id={id} className={cn(FIELD_LABEL_CLASS, text.label)}>{children}</h3>;
}
