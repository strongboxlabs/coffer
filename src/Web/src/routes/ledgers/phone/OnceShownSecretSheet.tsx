import { useId, useRef, type KeyboardEvent, type ReactNode, type RefObject } from 'react';

import { ActionFooter } from '@/components/ui/ActionFooter';
import { Modal } from '@/components/ui/Modal';
import { keepBackwardTabInside } from '@/components/ui/modalFocus';

/** What the sheet does when it is asked to close by any way but its own button: nothing. */
function stayOpen() {}

/**
 * The sheet a secret is shown in once on a phone (ADR-0135, once-shown sheets): recovery codes, an
 * issued token, the master key, a backup passphrase, an invite link. It is full height, with the
 * desktop's own words for its title and its one docked, full-width button (`doneLabel`: Done,
 * Continue, Hide).
 *
 * It cannot be dismissed by anything but that button, for as long as it is on screen: no Close in the
 * header, the backdrop does nothing, Escape is ignored, and the browser's Back is refused (the entry
 * stays for the next one). The secret may not be reachable again, and a stray tap, a key or a gesture
 * must not lose it. A sheet holds the layout still while it is open (Modal), so a rotation or a
 * folding screen does not swap the page and drop what is shown.
 *
 * The caller draws the secret in `children` and unmounts the sheet from `onDone`; the sheet keeps
 * nothing. `doneDisabled` is for a sheet whose button waits on the reader (recovery codes: the
 * acknowledgement); `fallbackFocusRef` is where focus goes on close when what opened the sheet is gone.
 */
export function OnceShownSecretSheet({
    title,
    doneLabel,
    onDone,
    doneDisabled = false,
    fallbackFocusRef,
    children,
}: {
    title: string;
    doneLabel: string;
    onDone: () => void;
    doneDisabled?: boolean;
    fallbackFocusRef?: RefObject<HTMLElement | null>;
    children: ReactNode;
}) {
    const titleId = useId();
    // Opens on the header, which draws no ring, and not on the button: a stray Enter cannot finish it.
    const headerRef = useRef<HTMLDivElement | null>(null);
    const bodyRef = useRef<HTMLDivElement | null>(null);
    // The header is not a Tab stop, so Modal's trap does not see a backward Tab from it.
    const keepTabInside = (e: KeyboardEvent<HTMLDivElement>) => {
        keepBackwardTabInside(e, bodyRef.current);
    };
    return (
        <Modal
            open
            onClose={stayOpen}
            placement="sheet"
            fullHeight
            initialFocusRef={headerRef}
            fallbackFocusRef={fallbackFocusRef}
            dismissOnBackdrop={false}
            dismissOnEsc={false}
            backRefused
            titleId={titleId}
        >
            <div ref={bodyRef} className="flex min-h-0 flex-1 flex-col pt-safe">
                <div
                    ref={headerRef}
                    tabIndex={-1}
                    onKeyDown={keepTabInside}
                    className="flex min-h-fixed-56px flex-none items-center border-b border-border px-4 py-1 outline-none"
                >
                    <h2 id={titleId} className="min-w-0 flex-1 truncate text-[1.0625rem] font-semibold text-text">
                        {title}
                    </h2>
                </div>
                <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">{children}</div>
                <div className="flex-none border-t border-border bg-surface pb-safe">
                    <div className="px-4 pb-3 pt-2">
                        <ActionFooter
                            layout="stacked"
                            confirm={{ label: doneLabel, onClick: onDone, disabled: doneDisabled }}
                        />
                    </div>
                </div>
            </div>
        </Modal>
    );
}
