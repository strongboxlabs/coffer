import { useCallback, useState } from 'react';
import { Menu } from 'lucide-react';

import { cn } from '@/lib/cn';

import { GoToSheet } from './GoToSheet';

/**
 * The phone's Menu button and the "Go to" sheet it opens (ADR-0134 D3): a 44px button at
 * the left of the Overview's and Reminders' title bar, standing in for the rail those pages
 * hide. The sheet is mounted only while open, so it asks for nothing until it is tapped.
 */
export function GoToMenu({ className }: { className?: string }) {
    const [open, setOpen] = useState(false);
    const close = useCallback(() => setOpen(false), []);
    return (
        <>
            <button
                type="button"
                aria-label="Menu"
                aria-haspopup="dialog"
                onClick={() => setOpen(true)}
                className={cn(
                    'flex size-control-44px flex-none items-center justify-center rounded text-text hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                    className,
                )}
            >
                <Menu className="size-icon-lg" aria-hidden />
            </button>
            {open ? <GoToSheet onClose={close} /> : null}
        </>
    );
}
