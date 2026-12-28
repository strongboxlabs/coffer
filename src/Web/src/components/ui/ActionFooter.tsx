import type { ReactNode, Ref } from 'react';

import { Button } from './Button';
import { cn } from '@/lib/cn';

// The one shape for "commit or back out" — ADR-0021 Rule 9.
//
// WHY A PRIMITIVE. Right-aligned Cancel-then-commit held only by habit lets a
// footer go left-aligned because nothing says otherwise. A convention that
// lives in a component cannot drift; one that lives in prose drifts the moment
// someone writes the next footer without reading the last.
//
// WHY PROPS AND NOT `onCancel` / `onSave`. The footers in this app come in four
// shapes, and a two-callback API fits one of them and fights the rest:
//
//     cancel + confirm                 the common case
//     cancel + tertiary + confirm      the import wizard's Back
//     tertiary + confirm               "Import another" / "Done", no cancel
//     a decision pair                  "Deny" / "Allow"
//
// So each slot is optional and the labels are free text. What the primitive
// fixes is the part that should never vary: placement, order, variants, size,
// and the gap. What it leaves open is wording, which is a product decision.
//
// ORDER IS THE POINT. Rendering is tertiary → cancel → confirm regardless of
// prop order, so the commit action is always furthest right and the retreat is
// never where a confident click lands.

interface Slot {
    label: ReactNode;
    onClick?: () => void;
    /** Unavailable: a required field is empty, nothing has changed. */
    disabled?: boolean;
    /** Busy: a request it waits on is in flight. The button keeps focus and
     *  refuses to act (pending.ts, ADR-0023 §L). */
    pending?: boolean;
    /** What it reads while pending ("Saving…"); neither label reads the
     *  pending state itself (PendingLabel, which keeps the button's size). */
    pendingLabel?: ReactNode;
    /** `submit` when the footer sits in a <form> that owns the action. */
    type?: 'button' | 'submit';
}

export interface ActionFooterProps {
    /** The retreat. `secondary` — visible, but never competing with confirm. */
    cancel?: Slot;
    /** The commit. `primary`, or `danger` when it destroys something. */
    confirm?: Slot & { variant?: 'primary' | 'danger' };
    /** A third, lower-weight action: Back, Import another. `ghost`. */
    tertiary?: Slot;
    /**
     * Focus target for the affirmative. ConfirmDialog focuses its confirm
     * button on open, so the primitive has to expose it — otherwise the most
     * safety-critical footer in the app would be the one exception to the rule.
     *
     * A top-level prop rather than `confirm.ref`: a property literally named
     * `ref` on a plain object trips react-hooks/refs ("Cannot access refs
     * during render"), because the rule cannot tell that object apart from a
     * real ref.
     */
    confirmRef?: Ref<HTMLButtonElement>;
    /** Shown left of the buttons — dirty state, validation, a hint. */
    note?: ReactNode;
    /**
     * The footer sits in an editor dialog (EditorDialog's `@container/dialog`
     * card). When the dialog is narrow enough to stack (a phone), its buttons
     * take the 44px touch height the editors' own Cancel and Save take. The
     * size stays the primitive's: this names where the footer is, not a size.
     */
    dialog?: boolean;
    /**
     * `inline` (default): one right-aligned row, as above. `stacked`: the phone's
     * footer. An optional `summary` line over one full-width row of buttons at the touch
     * size, each taking an equal share of it (three slots too: the retreat as a plain text
     * button at the left, the commit last). The order and variants are the same; what changes
     * is the shape, so a phone footer is this primitive and not a second one.
     */
    layout?: 'inline' | 'stacked';
    /** Stacked only: the line over the buttons (what the commit will do, or why it
     *  cannot). */
    summary?: ReactNode;
    /** Stacked only: the cancel button keeps a narrow fixed share of the row and the commit
     *  takes the rest, where the commit's label is the long one (a merge's "Fold into
     *  selected"). */
    narrowCancel?: boolean;
    /** Stacked, two slots only: the commit's label is the long one and must stay on one line (a
     *  pending "Tap your authenticator…"). Both labels are drawn at the size that fits half of a 360px
     *  phone, and a little larger where the row is wide enough (ADR-0135). */
    fitLabels?: boolean;
    className?: string;
}

/** A button's height in a narrow editor dialog, as the editors size theirs. */
const NARROW_DIALOG_BUTTON = '@max-3xl/dialog:h-control-44px';

/** A stacked footer's buttons share the row equally; `min-w-0` lets a long label (a pending
 *  "Tap your authenticator…") give way, so one half never widens past its share. The padding is the
 *  narrow share's 12px, as three buttons have, and the label may wrap onto a second line inside the
 *  touch height (two 16px lines fit 48px), so a prompt the reader must follow is read whole. */
const STACKED_BUTTON = 'min-w-0 flex-1 px-3 whitespace-normal text-center leading-tight';

/** A stacked two-slot footer whose long label must stay on one line (`fitLabels`). Each half leaves its
 *  width less a 6px padding on both sides, and the 23-character pending label needs 140px at 12px,
 *  152px at 13px and 164px at 14px, so the size follows the width the row has: 12px up to a 360px
 *  phone's 328px row, 13px from a 348px row, 14px from a 372px row. The row is the container the
 *  size is asked of, so it follows the footer's own width, not the screen's. */
const STACKED_FITTED = 'min-w-0 flex-1 whitespace-nowrap px-1.5 text-xs @[21.75rem]:text-[0.8125rem] @[23.25rem]:text-sm';

/** Three share a phone's width: the label gives way before the button grows, and the padding is a
 *  button's own inside a narrow share. */
const STACKED_OF_THREE = 'min-w-0 flex-1 px-3';

/** The cancel button of a stacked footer whose commit is the long one. */
const STACKED_NARROW_CANCEL = 'w-fixed-96px flex-none';

export function ActionFooter({
    cancel,
    confirm,
    tertiary,
    confirmRef,
    note,
    dialog = false,
    layout = 'inline',
    summary,
    narrowCancel = false,
    fitLabels = false,
    className,
}: ActionFooterProps) {
    const stacked = layout === 'stacked';
    const size = stacked ? 'touch' : 'sm';
    const slots = [tertiary, cancel, confirm].filter((slot) => slot !== undefined).length;
    const ofThree = slots > 2;
    const sized = stacked
        ? ofThree
            ? STACKED_OF_THREE
            : fitLabels
              ? STACKED_FITTED
              : STACKED_BUTTON
        : dialog
          ? NARROW_DIALOG_BUTTON
          : undefined;
    const cancelSized = stacked && narrowCancel && !ofThree ? STACKED_NARROW_CANCEL : sized;
    const noteNode = note !== undefined && note !== null ? (
        <span className={stacked ? 'text-xs text-text-muted' : 'mr-auto text-xs text-text-muted'}>{note}</span>
    ) : null;
    const buttons = (
        <>
            {tertiary ? (
                <Button
                    type={tertiary.type ?? 'button'}
                    variant="ghost"
                    size={size}
                    onClick={tertiary.onClick}
                    disabled={tertiary.disabled}
                    pending={tertiary.pending}
                    pendingLabel={tertiary.pendingLabel}
                    className={sized}
                >
                    {tertiary.label}
                </Button>
            ) : null}
            {cancel ? (
                <Button
                    type={cancel.type ?? 'button'}
                    variant="secondary"
                    size={size}
                    onClick={cancel.onClick}
                    disabled={cancel.disabled}
                    pending={cancel.pending}
                    pendingLabel={cancel.pendingLabel}
                    className={cancelSized}
                >
                    {cancel.label}
                </Button>
            ) : null}
            {confirm ? (
                <Button
                    ref={confirmRef}
                    type={confirm.type ?? 'button'}
                    variant={confirm.variant ?? 'primary'}
                    size={size}
                    onClick={confirm.onClick}
                    disabled={confirm.disabled}
                    pending={confirm.pending}
                    pendingLabel={confirm.pendingLabel}
                    className={sized}
                >
                    {confirm.label}
                </Button>
            ) : null}
        </>
    );
    if (!stacked) {
        return (
            <div className={cn('flex items-center justify-end gap-2', className)}>
                {noteNode}
                {buttons}
            </div>
        );
    }
    // One row on a phone, three slots too: 12px apart, and 8px apart where three share the width.
    return (
        <div className={cn('flex flex-col gap-2', className)}>
            {summary !== undefined && summary !== null ? (
                <div className="text-sm text-text">{summary}</div>
            ) : null}
            {noteNode}
            <div className={cn(ofThree ? 'flex gap-2' : 'flex gap-3', fitLabels && !ofThree && '@container')}>{buttons}</div>
        </div>
    );
}
