import { useEffect, useRef, useState, type RefObject } from 'react';

import { ActionFooter } from './ActionFooter';
import { Modal, type ModalPlacement } from './Modal';
import { SheetGrabBar } from './SheetGrabBar';
import { cn } from '@/lib/cn';

// ConfirmDialog — modal confirm for destructive / consequential
// actions. Drop-in replacement for `window.confirm` when the action
// warrants more than a browser-default OK/Cancel chrome (per ADR-0023
// §E: nag dialogs are only warranted for genuinely destructive
// content; this primitive is that lever).
//
// Contract:
//
//   * Controlled visibility — caller renders / unmounts the dialog
//     via `open`. State changes through `onCancel` (Esc, Cancel
//     button, backdrop click) and `onConfirm` (the affirmative
//     button). The component never closes itself.
//   * Keyboard: Esc → onCancel (per ADR-0023 §L); Enter inside the
//     dialog → onConfirm (the affirmative button receives focus on
//     mount so this works naturally).
//   * Click outside the panel → onCancel (per ADR-0023 §L modal
//     dismissal). Pass `dismissOnBackdrop={false}` if the action is
//     critical enough to require explicit Cancel.
//   * Variant: `danger` swaps the Confirm button to the destructive
//     style (red fill); use for delete / drop / revoke flows.
//
// Why not a third-party dialog (Radix etc): same posture as the
// ContextMenu primitive — zero new deps in this PR, hand-roll until
// the count of modal surfaces makes a library justify itself.

export type ConfirmDialogVariant = 'neutral' | 'danger';

export interface ConfirmDialogProps {
    /** Render only when true; unmount when false. */
    open: boolean;
    /** Heading text at the top of the panel. Short and direct
     *  ("Delete 12 transactions?"). */
    title: string;
    /** Optional body — a single string or pre-formatted ReactNode.
     *  Use to explain what will happen + warn about
     *  irreversibility for destructive variants. */
    body?: React.ReactNode;
    /** Label on the affirmative button. Default: "Confirm". */
    confirmLabel?: string;
    /** Label on the dismissive button. Default: "Cancel". */
    cancelLabel?: string;
    /** Visual treatment for the affirmative button. */
    variant?: ConfirmDialogVariant;
    /** Fired when the user picks the affirmative action. The
     *  component does NOT auto-close — the parent decides when to
     *  unmount (commonly: after the mutation completes). */
    onConfirm: () => void;
    /** Fired when the user cancels (Esc, Cancel button, backdrop). */
    onCancel: () => void;
    /** Disable the affirmative button: it is unavailable for a reason
     *  other than a request in flight. For that, pass `isConfirming`. */
    confirmDisabled?: boolean;
    /** If false, clicking the backdrop is a no-op. Default true. */
    dismissOnBackdrop?: boolean;
    /** When set, the Confirm button is gated on the user typing this
     *  exact phrase into a confirmation input. Used for bulk-destructive
     *  actions (ADR-0024 — typed confirmation when count > 100) so a
     *  single accidental click can't catastrophically delete N rows.
     *  Comparison is case-insensitive, whitespace-trimmed. */
    requireTypedConfirmation?: string;
    /** When true, the confirm's request is in flight: the Confirm button
     *  reads "Working…", keeps focus, and refuses a press from the mouse,
     *  Enter or Space (pending.ts, ADR-0023 §L). A double click sends one
     *  request: the first press holds the button until the request it
     *  started has settled, before this flag has rendered. */
    isConfirming?: boolean;
    /** Where focus goes on close when the control that opened the confirm
     *  cannot take it back, because the confirmed action took it away (Modal's
     *  fallbackFocusRef, ADR-0023 §L): a Clear log that empties its list and
     *  goes with it hands focus to the list. */
    fallbackFocusRef?: RefObject<HTMLElement | null>;
    /** Where the panel sits (Modal's placement); default centred. A sheet is
     *  full width, draws the grab bar, and refuses the browser's Back while the
     *  confirm's request is in flight (ADR-0132 D4: `isConfirming`). */
    placement?: ModalPlacement;
}

export function ConfirmDialog({
    open,
    title,
    body,
    confirmLabel = 'Confirm',
    cancelLabel = 'Cancel',
    variant = 'neutral',
    onConfirm,
    onCancel,
    confirmDisabled = false,
    dismissOnBackdrop = true,
    requireTypedConfirmation,
    isConfirming = false,
    fallbackFocusRef,
    placement = 'centred',
}: ConfirmDialogProps) {
    const confirmRef = useRef<HTMLButtonElement | null>(null);
    const typeInputRef = useRef<HTMLInputElement | null>(null);
    const [typedValue, setTypedValue] = useState('');

    const typedSatisfied =
        requireTypedConfirmation === undefined
        || typedValue.trim().toLowerCase()
            === requireTypedConfirmation.trim().toLowerCase();
    // Unavailable (the phrase is not typed yet) is not busy: a confirm whose
    // request is in flight stays focused and refuses to act instead.
    const affirmDisabled = confirmDisabled || !typedSatisfied;

    // Reset typed-confirmation text on close so a subsequent open
    // doesn't show stale input.
    useEffect(() => {
        if (!open) setTypedValue('');
    }, [open]);

    // Focus: when typed confirmation is required, focus the input so the user
    // can start typing immediately; otherwise focus Confirm so Enter commits.
    // (Runs after Modal's default focus — child effect first — so this wins.
    // Esc / backdrop / focus-trap / return-focus are handled by Modal.)
    useEffect(() => {
        if (!open) return;
        if (requireTypedConfirmation !== undefined) {
            typeInputRef.current?.focus();
        } else {
            confirmRef.current?.focus();
        }
    }, [open, requireTypedConfirmation]);

    return (
        <Modal
            open={open}
            onClose={onCancel}
            titleId="confirm-dialog-title"
            dismissOnBackdrop={dismissOnBackdrop}
            fallbackFocusRef={fallbackFocusRef}
            placement={placement}
            backRefused={isConfirming}
            className={placement === 'sheet' ? undefined : 'max-w-md'}
        >
            {placement === 'sheet' ? <SheetGrabBar /> : null}
            <div className="flex flex-col gap-4 p-5">
                <h2
                    id="confirm-dialog-title"
                    className={cn(
                        'text-base font-semibold',
                        variant === 'danger' ? 'text-state-danger' : 'text-text',
                    )}
                >
                    {title}
                </h2>
                {body ? (
                    <div className="text-sm leading-relaxed text-text-muted">
                        {body}
                    </div>
                ) : null}
                {requireTypedConfirmation !== undefined ? (
                    <label className="flex flex-col gap-1 text-sm">
                        <span className="text-text-muted">
                            Type{' '}
                            <code className="rounded bg-surface-muted px-1 py-0.5 font-mono text-xs text-text">
                                {requireTypedConfirmation}
                            </code>{' '}
                            to confirm:
                        </span>
                        <input
                            ref={typeInputRef}
                            type="text"
                            value={typedValue}
                            onChange={(e) => setTypedValue(e.target.value)}
                            onKeyDown={(e) => {
                                // Enter presses Confirm, as Enter in a form's field
                                // presses its default button: Confirm refuses it while
                                // unavailable or busy, and a press it is held by.
                                if (e.key === 'Enter') {
                                    e.preventDefault();
                                    confirmRef.current?.click();
                                }
                            }}
                            autoComplete="off"
                            spellCheck={false}
                            className={cn(
                                'rounded border border-border bg-surface font-mono focus:outline-none focus:ring-2 focus:ring-accent',
                                // A sheet's field is the phone's 48px field, and 16px so a phone does not zoom to it.
                                placement === 'sheet' ? 'h-control-48px px-3 text-base' : 'px-2 py-1 text-sm',
                            )}
                        />
                    </label>
                ) : null}
                <ActionFooter
                    className="pt-1"
                    // A sheet's buttons are the phone's: full width, at the touch height.
                    layout={placement === 'sheet' ? 'stacked' : 'inline'}
                    confirmRef={confirmRef}
                    cancel={{ label: cancelLabel, onClick: onCancel }}
                    confirm={{
                        label: confirmLabel,
                        pendingLabel: 'Working…',
                        onClick: onConfirm,
                        disabled: affirmDisabled,
                        pending: isConfirming,
                        variant: variant === 'danger' ? 'danger' : 'primary',
                    }}
                />
            </div>
            {placement === 'sheet' ? <div aria-hidden className="pb-safe" /> : null}
        </Modal>
    );
}
