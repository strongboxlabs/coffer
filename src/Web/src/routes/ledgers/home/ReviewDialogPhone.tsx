import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';

import type { ActionFooterProps } from '@/components/ui/ActionFooter';
import { cn } from '@/lib/cn';
import type { AccountSummary } from '@/lib/types';
import { HostStateSheet } from '@/routes/ledgers/register/investment/phone/HostStateSheet';

/** The words of a state without an editor, centred under the sheet's header. */
const PHONE_MESSAGE = 'px-6 pt-8 text-center text-[0.9375rem] leading-[1.45]';

/**
 * The phone layout of Review: the phone editor sheet of the row's kind once the editor can
 * open (the host passes it as `editor`), else a sheet in its frame that says why not, in the
 * dialog's own words (a read in flight, a failed read with Retry, a row gone from its register,
 * a row read-only here with the link to where it was entered). Every state without an editor
 * ends in Close.
 */
export function PhoneReview({
    heading, subtitle, onClose, state, confirm, owner, ledgerId, headerId, editor,
}: {
    heading: string;
    subtitle: ReactNode;
    onClose: () => void;
    state: 'loading' | 'failed' | 'gone' | 'readOnly' | 'ready';
    /** The failed read's Retry, written out where its press is. */
    confirm: ActionFooterProps['confirm'];
    owner: AccountSummary | null;
    ledgerId: string;
    headerId: string;
    editor: ReactNode;
}) {
    if (state === 'ready') return editor;
    const frame = { heading, subtitle, onClose };
    switch (state) {
        case 'loading':
            return (
                <HostStateSheet {...frame}>
                    <p className={cn(PHONE_MESSAGE, 'text-text-subtle')}>Loading…</p>
                </HostStateSheet>
            );
        case 'failed':
            return (
                <HostStateSheet {...frame} confirm={confirm}>
                    <p role="alert" className={cn(PHONE_MESSAGE, 'text-state-danger')}>
                        Could not load this transaction.
                    </p>
                </HostStateSheet>
            );
        case 'gone':
            return (
                <HostStateSheet {...frame}>
                    <p className={cn(PHONE_MESSAGE, 'text-text-muted')}>This row is no longer in its register.</p>
                </HostStateSheet>
            );
        case 'readOnly':
            return (
                <HostStateSheet {...frame}>
                    <div className={cn(PHONE_MESSAGE, 'text-text-muted')}>
                        <p>
                            {owner !== null
                                ? `This row is read-only here: it belongs to a transaction entered from ${owner.name}.`
                                : 'This row is read-only here.'}
                        </p>
                        {owner !== null ? (
                            // The account's page takes the place of the sheet's history entry, and
                            // leaving the page closes the sheet: no entry is popped or left behind.
                            <Link
                                to="/ledgers/$ledgerId/accounts/$accountId"
                                params={{ ledgerId, accountId: owner.id }}
                                search={{ focus: headerId }}
                                replace
                                className="mt-2 flex min-h-control-44px items-center justify-center font-medium text-accent"
                            >
                                Open in {owner.name} →
                            </Link>
                        ) : null}
                    </div>
                </HostStateSheet>
            );
    }
}
