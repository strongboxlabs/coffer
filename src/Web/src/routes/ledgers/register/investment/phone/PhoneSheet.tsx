import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { X } from 'lucide-react';

import { Modal } from '@/components/ui/Modal';
import { keepBackwardTabInside } from '@/components/ui/modalFocus';
import { SheetGrabBar } from '@/components/ui/SheetGrabBar';
import { cn } from '@/lib/cn';

import { useKeypadInset } from './editor/useKeypadInset';

/**
 * The phone register's bottom sheet: a Modal seated at the bottom edge (its focus,
 * Escape, backdrop and stacking are Modal's), with a grab bar, a header that is at
 * least 56px tall with a 44px Close, a body, and room under it for the device's own
 * chrome. A sheet holds no draft, so a press on the backdrop closes it.
 *
 * `dismissible` false is for a sheet that holds a draft: no Close, and neither the backdrop
 * nor Escape closes it. The caller then draws its own way out and decides when it may be used.
 * The browser's Back closes any sheet, such a one included (Modal, components/ui/sheetHistory.ts).
 *
 * `tall` is the Filter's: a sheet that stops short of the top of the screen, its body
 * scrolling inside it, a `toolbar` kept in view under the header and its `footer` under
 * the body.
 *
 * `picker` is the editor's lists': a sheet as high as its content, up to the room under the
 * editor's own header (it never covers the top 112px), its body scrolling inside it.
 *
 * `partial` is a report drill's: a sheet as high as its content, up to the tall sheet's cap (the page's title
 * bar stays in view), its body scrolling inside it.
 *
 * The header is either a `title` (a heading) or a `header` node a caller draws itself
 * (a row's facts), which then needs an `ariaLabel` to name the dialog.
 */
export function PhoneSheet({
    title,
    header,
    ariaLabel,
    onClose,
    tall = false,
    picker = false,
    partial = false,
    dismissible = true,
    headerClose = true,
    toolbar,
    aboveKeypad = false,
    backRefused = false,
    footer,
    children,
}: {
    title?: string;
    header?: ReactNode;
    ariaLabel?: string;
    onClose: () => void;
    tall?: boolean;
    /** A picker (see above). A `tall` sheet is the Filter's and takes precedence. */
    picker?: boolean;
    /** A report drill's (see above). A `tall` or `picker` sheet takes precedence. */
    partial?: boolean;
    dismissible?: boolean;
    /** False for a sheet whose `footer` holds the Close (a header without its own): the sheet
     *  still closes on the backdrop and Escape. */
    headerClose?: boolean;
    /** Kept in view under the header while the body scrolls (a picker's search). Tall or picker only. */
    toolbar?: ReactNode;
    /** A sheet with a field typed into: its bottom edge rises over the on-screen keyboard. */
    aboveKeypad?: boolean;
    /** A request is in flight: the browser's Back leaves the sheet open, as its Close does. */
    backRefused?: boolean;
    footer?: ReactNode;
    children: ReactNode;
}) {
    const titleId = useId();
    const scrolls = tall || picker || partial;
    const keypad = useKeypadInset(aboveKeypad);
    // A sheet opens with focus on its header, which draws no ring, and not on Close, which
    // would show the keyboard ring to a touch user. Modal still traps Tab and hands focus
    // back to what opened the sheet.
    const headerRef = useRef<HTMLDivElement | null>(null);
    const bodyRef = useRef<HTMLDivElement | null>(null);
    const closeInHeader = dismissible && headerClose;
    // The header is not a Tab stop, so Modal's trap does not see a backward Tab from it.
    const keepTabInside = (e: KeyboardEvent<HTMLDivElement>) => {
        keepBackwardTabInside(e, bodyRef.current);
    };
    return (
        <Modal
            open
            onClose={onClose}
            placement="sheet"
            initialFocusRef={headerRef}
            fullHeight={scrolls}
            dismissOnBackdrop={dismissible}
            dismissOnEsc={dismissible}
            backRefused={backRefused}
            titleId={title !== undefined ? titleId : undefined}
            ariaLabel={title !== undefined ? undefined : ariaLabel}
            className={tall ? 'max-h-sheet-tall' : picker ? 'h-auto max-h-sheet-picker' : partial ? 'h-auto max-h-sheet-tall' : undefined}
        >
            <div
                ref={bodyRef}
                className={cn('flex flex-col', scrolls && 'min-h-0 flex-1')}
                style={aboveKeypad && keypad > 0 ? { paddingBottom: keypad } : undefined}
            >
                <SheetGrabBar />
                <div
                    ref={headerRef}
                    tabIndex={-1}
                    onKeyDown={keepTabInside}
                    className={cn('flex min-h-fixed-56px flex-none items-center gap-2 border-b border-border py-1 pl-4 outline-none', closeInHeader ? 'pr-1' : 'pr-4')}
                >
                    {title !== undefined ? (
                        <h2 id={titleId} className="min-w-0 flex-1 truncate text-[1.0625rem] font-semibold text-text">
                            {title}
                        </h2>
                    ) : (
                        <div className="min-w-0 flex-1">{header}</div>
                    )}
                    {closeInHeader ? (
                        <button
                            type="button"
                            onClick={onClose}
                            aria-label="Close"
                            className="flex size-control-44px flex-none items-center justify-center rounded text-text-muted hover:bg-surface-hover hover:text-text"
                        >
                            <X className="size-icon-lg" aria-hidden />
                        </button>
                    ) : null}
                </div>
                {toolbar !== undefined ? <div className="flex-none border-b border-border">{toolbar}</div> : null}
                <div className={cn(scrolls && 'min-h-0 flex-1 overflow-y-auto')}>{children}</div>
                {footer !== undefined ? (
                    <div className="flex-none border-t border-border bg-surface pb-safe">
                        <div className="px-4 pb-3 pt-2">{footer}</div>
                    </div>
                ) : (
                    <div className="pb-safe" />
                )}
            </div>
        </Modal>
    );
}
