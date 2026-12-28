import { useState } from 'react';

import { ActionFooter } from '@/components/ui/ActionFooter';
import {
    FieldSizeContext, FieldTextContext, PHONE_FIELD, PHONE_FIELD_TEXT,
} from '@/components/ui/fieldSize';
import { Input } from '@/components/ui/Input';
import { Modal, type ModalPlacement } from '@/components/ui/Modal';
import { SheetGrabBar } from '@/components/ui/SheetGrabBar';

/**
 * Name a delimited-file layout — the one dialog behind every "save this as" and
 * "rename this".
 *
 * <b>A dialog rather than a row that appears in place.</b> A name field revealed inside
 * the wizard's Layout bar has no way of going away again: once shown it sits there
 * through everything else, and the bar changes height under the reader. A
 * dialog opens, is answered or dismissed, and leaves nothing behind.
 *
 * Shared because the settings panel asks the same question about the same things, and
 * a second copy of "what may a layout be called" is how the two drift apart — one
 * checking for a clash while the other lets the unique index answer with a 409.
 *
 * The rule itself belongs to the CALLER: saving a copy may not reuse any existing name,
 * while renaming may keep its own. So the component owns the box and the wiring, and
 * `validateName` owns what is allowed.
 *
 * `placement` is where the question sits (Modal's): the desktop's centred dialog by default, a bottom
 * sheet on the phone, with the phone's 48 px field, 13 px label and stacked full-width buttons, and the
 * browser's Back refused while the write is in flight (ADR-0135, sheet placement). The words and the
 * rule are the same in both.
 */
export function LayoutNameDialog({
    title, label, initialName, submitLabel, pending, error, validateName, onSubmit, onClose,
    placement = 'centred',
}: {
    title: string;
    label: string;
    initialName: string;
    submitLabel: string;
    pending: boolean;
    /** A failure from the write itself, as opposed to a name that was never allowed. */
    error: string | null;
    /** Why this name cannot be used, or null when it can. */
    validateName: (name: string) => string | null;
    onSubmit: (name: string) => void;
    onClose: () => void;
    placement?: ModalPlacement;
}) {
    const [name, setName] = useState(initialName);
    const trimmed = name.trim();
    // Answered while the name is being typed, rather than as a failed request
    // afterwards — and not while the box is still empty, which is a starting state
    // rather than a mistake.
    const problem = trimmed === '' ? null : validateName(trimmed);
    const sheet = placement === 'sheet';

    const form = (
        <form
            className="space-y-3 p-4"
            onSubmit={(e) => { e.preventDefault(); onSubmit(trimmed); }}
        >
            <h2 id="layout-name-title" className="text-sm font-medium">{title}</h2>
            <label className="block">
                <span className={`${sheet ? PHONE_FIELD_TEXT.note : 'text-xs'} text-text-muted`}>{label}</span>
                <Input
                    className="mt-1 w-full"
                    value={name}
                    autoFocus
                    placeholder="e.g. Card statement CSV"
                    onChange={(e) => setName(e.target.value)}
                />
            </label>
            {problem !== null ? (
                <p role="alert" className={`${sheet ? PHONE_FIELD_TEXT.note : 'text-xs'} text-state-warning`}>{problem}</p>
            ) : null}
            {error !== null ? (
                <p role="alert" className={`${sheet ? PHONE_FIELD_TEXT.note : 'text-xs'} text-state-danger`}>{error}</p>
            ) : null}
            <ActionFooter
                layout={sheet ? 'stacked' : 'inline'}
                cancel={{ label: 'Cancel', onClick: onClose }}
                confirm={{
                    label: submitLabel,
                    pendingLabel: 'Saving…',
                    type: 'submit',
                    disabled: trimmed === '' || problem !== null,
                    pending,
                }}
            />
        </form>
    );

    if (!sheet) {
        return (
            <Modal open onClose={onClose} titleId="layout-name-title" className="max-w-sm">
                {form}
            </Modal>
        );
    }
    return (
        <Modal open onClose={onClose} titleId="layout-name-title" placement="sheet" backRefused={pending}>
            <SheetGrabBar />
            <FieldSizeContext.Provider value={PHONE_FIELD}>
                <FieldTextContext.Provider value={PHONE_FIELD_TEXT}>{form}</FieldTextContext.Provider>
            </FieldSizeContext.Provider>
            <div aria-hidden className="pb-safe" />
        </Modal>
    );
}
