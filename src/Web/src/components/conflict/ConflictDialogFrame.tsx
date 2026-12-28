import { useRef, type ReactNode } from 'react';

import { Modal, type ModalPlacement } from '@/components/ui/Modal';
import { keepBackwardTabInside } from '@/components/ui/modalFocus';
import { SheetGrabBar } from '@/components/ui/SheetGrabBar';
import { cn } from '@/lib/cn';

import type { ConflictLine } from './conflictLines';
import { CONFLICT_COLUMNS } from './conflictWords';

// The frame every version-conflict dialog is drawn in (FU-100, ADR-0126): a transaction's
// and every other thing's. On the desktop it is the centred dialog; on the phone it is a
// bottom sheet with a grab bar, opening on its heading, which draws no ring, as every
// phone sheet does. Modal traps Tab, hands focus back and closes the sheet on the
// browser's Back; the frame adds the heading's own backward Tab and the safe-area pad.

export function ConflictDialogFrame({ titleId, title, placement, onCancel, children }: {
    titleId: string;
    title: string;
    /** Where the dialog sits (Modal's); the phone's is a sheet. */
    placement: ModalPlacement;
    /** Escape, the backdrop and the sheet's Back all answer Cancel. */
    onCancel: () => void;
    children: ReactNode;
}) {
    const sheet = placement === 'sheet';
    // A sheet opens on its heading; the desktop dialog opens on its first choice.
    const contentRef = useRef<HTMLDivElement | null>(null);
    const headingRef = useRef<HTMLHeadingElement | null>(null);
    return (
        <Modal
            open
            onClose={onCancel}
            titleId={titleId}
            placement={placement}
            initialFocusRef={sheet ? headingRef : undefined}
            className={sheet ? undefined : 'max-w-lg'}
        >
            {sheet ? <SheetGrabBar /> : null}
            <div ref={contentRef} className="flex flex-col gap-4 p-5">
                <h2
                    ref={headingRef}
                    id={titleId}
                    tabIndex={sheet ? -1 : undefined}
                    // The heading is not a Tab stop, so Modal's trap does not see a backward Tab from it.
                    onKeyDown={sheet ? (e) => { keepBackwardTabInside(e, contentRef.current); } : undefined}
                    className={cn(
                        'font-semibold text-text',
                        sheet ? 'text-[1.0625rem] leading-[1.3] outline-none' : 'text-base',
                    )}
                >
                    {title}
                </h2>
                {children}
            </div>
            {sheet ? <div aria-hidden className="pb-safe" /> : null}
        </Modal>
    );
}

/**
 * The table of the fields that differ. On a phone the rows are touch rows: 48px tall in 15px
 * text, the field name in a fixed 84px column. The weights and faces are the desktop's: the
 * headings and field names medium, every value in the text face.
 */
export function ConflictTable({ lines, sheet }: { lines: readonly ConflictLine[]; sheet: boolean }) {
    return (
        <table className={cn('w-full text-left', sheet ? 'text-[0.9375rem] leading-5' : 'text-sm')}>
            <thead>
                <tr className={sheet ? 'text-[0.8125rem] text-text-muted' : 'text-xs text-text-muted'}>
                    <th scope="col" className={cn('py-1 pr-3 font-medium', sheet && 'w-fixed-84px pr-2')}>
                        {CONFLICT_COLUMNS.field}
                    </th>
                    <th scope="col" className={cn('py-1 pr-3 font-medium', sheet && 'pr-2')}>
                        {CONFLICT_COLUMNS.mine}
                    </th>
                    <th scope="col" className="py-1 font-medium">
                        {CONFLICT_COLUMNS.current}
                    </th>
                </tr>
            </thead>
            <tbody>
                {lines.map((line) => (
                    <tr key={line.label} className={cn('border-t border-border', sheet ? 'align-middle' : 'align-top')}>
                        <th
                            scope="row"
                            className={cn(
                                'py-1 pr-3 font-medium text-text',
                                sheet && 'h-fixed-48px w-fixed-84px pr-2 align-middle',
                            )}
                        >
                            {line.label}
                        </th>
                        <td className={cn('py-1 pr-3 text-text', sheet && 'h-fixed-48px pr-2 align-middle')}>
                            {line.mine}
                        </td>
                        <td className={cn('py-1 text-text', sheet && 'h-fixed-48px align-middle')}>
                            {line.current}
                        </td>
                    </tr>
                ))}
            </tbody>
        </table>
    );
}
