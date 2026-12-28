import { useEffect, useId, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

import {
    FieldSizeContext, FieldTextContext, PHONE_FIELD, PHONE_FIELD_TEXT,
} from '@/components/ui/fieldSize';
import { Modal } from '@/components/ui/Modal';
import { keepBackwardTabInside } from '@/components/ui/modalFocus';
import { usePendingButtonProps } from '@/components/ui/pending';
import { cn } from '@/lib/cn';

import { useKeypadInset } from './useKeypadInset';

/**
 * The phone editors' frame: one full-height sheet with a header, a body that scrolls and a
 * footer outside the scroll. The investment editor, the bank editor and the series editor all
 * draw inside it, so a screen's chrome is decided once.
 *
 *   header   the title, a line under it (a brokerage and its currency, a source account, a
 *            host's own subtitle), and Close at the touch size
 *   body     `bodyLead` (a host's own lines above the fields: Review's "Already accepted", a
 *            reminder's backlog note and its refused Post), then `bodySections`: the fields, or
 *            the series editor's sections, in one column
 *   footer   the host's EditorFooter, docked under the scroll and kept above the on-screen keyboard
 *
 * The frame owns what is the same on every editor: the phone's field contexts (48 px fields at
 * 13 px notes) over everything in it; Escape and the browser's Back pressing Close, so a sheet
 * holding a request in flight is not closed from outside it, as the button's own press is not
 * (pending.ts); a press on the backdrop doing nothing (`dismissOnBackdrop` is off: a draft is not
 * dropped by a stray tap); the footer riding above the keyboard (`useKeypadInset`); and the
 * field being typed in scrolled back into view when the keyboard rises over it. Nothing takes
 * focus on open: the header does, so no keypad rises. Back closes the sheet and drops the draft,
 * with no question (Modal, components/ui/sheetHistory.ts).
 *
 * The host's model, fields, footer and save stay the host's: the frame holds no draft.
 */
export function EditorSheetFrame({
    title, subtitle, pending, onClose, bodyLead, bodySections, footer, scrollToTopKey, besideSheets,
}: {
    /** The sheet's heading. */
    title: string;
    /** The line under it; nothing is drawn for null, undefined, false or the empty string. */
    subtitle?: ReactNode;
    /** A save (or any request the sheet holds) is in flight: Close, Escape and Back refuse. */
    pending: boolean;
    /** Close's action: the host's cancel. */
    onClose: () => void;
    /** The host's own lines above the fields, inside the scrolling body. */
    bodyLead?: ReactNode;
    /** The fields, or the sections, below `bodyLead`, in the body's one column. */
    bodySections: ReactNode;
    /** The docked footer (an EditorFooter), outside the scroll. */
    footer: ReactNode;
    /** The body scrolls back to its top each time this changes to something other than null
     *  or undefined: a host whose line sits above the fields (a refused Post) has it seen. */
    scrollToTopKey?: unknown;
    /** Sheets this one opens (pickers, line sheets), drawn beside it and not inside it: a sheet
     *  opened from this one keeps its own focus trap and its own Escape, and this one's Tab
     *  handling never sees its fields. */
    besideSheets?: ReactNode;
}) {
    const titleId = useId();
    const headerRef = useRef<HTMLDivElement | null>(null);
    const contentRef = useRef<HTMLDivElement | null>(null);
    const bodyRef = useRef<HTMLDivElement | null>(null);
    const closeRef = useRef<HTMLButtonElement | null>(null);
    const focusedRef = useRef<HTMLElement | null>(null);
    const pendingProps = usePendingButtonProps();
    const inset = useKeypadInset();

    useEffect(() => {
        if (scrollToTopKey !== null && scrollToTopKey !== undefined && bodyRef.current !== null) {
            bodyRef.current.scrollTop = 0;
        }
    }, [scrollToTopKey]);

    // With the keyboard up the footer rises and can cover the field being typed in: bring it
    // back into the part of the body that is left.
    useEffect(() => {
        if (inset > 0) focusedRef.current?.scrollIntoView?.({ block: 'nearest' });
    }, [inset]);

    const requestClose = () => closeRef.current?.click();
    const hasSubtitle = subtitle !== null && subtitle !== undefined && subtitle !== false && subtitle !== '';

    return (
        <>
            <Modal
                open
                onClose={requestClose}
                placement="sheet"
                fullHeight
                initialFocusRef={headerRef}
                dismissOnBackdrop={false}
                backRefused={pending}
                titleId={titleId}
            >
                <FieldSizeContext.Provider value={PHONE_FIELD}>
                    <FieldTextContext.Provider value={PHONE_FIELD_TEXT}>
                        <div
                            ref={contentRef}
                            className="flex min-h-0 flex-1 flex-col"
                            style={inset > 0 ? { paddingBottom: inset } : undefined}
                        >
                            <div
                                ref={headerRef}
                                tabIndex={-1}
                                // The header is not a Tab stop, so Modal's trap does not see a backward Tab from it.
                                onKeyDown={(e) => { keepBackwardTabInside(e, contentRef.current); }}
                                className="flex min-h-fixed-60px flex-none items-center gap-2 border-b border-border py-1 pl-4 pr-1 outline-none"
                            >
                                <div className="min-w-0 flex-1">
                                    <h2 id={titleId} className="truncate text-[1.0625rem] font-semibold leading-[1.3] text-text">
                                        {title}
                                    </h2>
                                    {hasSubtitle ? (
                                        <p className="truncate text-[0.8125rem] leading-[1.3] text-text-muted">{subtitle}</p>
                                    ) : null}
                                </div>
                                <button
                                    ref={closeRef}
                                    type="button"
                                    aria-label="Close"
                                    {...pendingProps(pending, () => onClose())}
                                    className={cn(
                                        'flex size-control-44px flex-none items-center justify-center rounded text-text-muted',
                                        'hover:bg-surface-hover hover:text-text',
                                        'aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
                                    )}
                                >
                                    <X className="size-icon-lg" aria-hidden />
                                </button>
                            </div>

                            <div
                                ref={bodyRef}
                                onFocus={(e) => { focusedRef.current = e.target as HTMLElement; }}
                                onBlur={() => { focusedRef.current = null; }}
                                className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 pt-1"
                            >
                                <div className="flex flex-col gap-4">
                                    {bodyLead}
                                    {bodySections}
                                </div>
                            </div>

                            <div className={cn('flex-none border-t border-border bg-surface shadow-sm', inset === 0 && 'pb-safe')}>
                                <div className="px-4 pb-3 pt-3">{footer}</div>
                            </div>
                        </div>
                    </FieldTextContext.Provider>
                </FieldSizeContext.Provider>
            </Modal>
            {besideSheets}
        </>
    );
}
