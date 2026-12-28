import type { ReactNode } from 'react';

import { ActionFooter, type ActionFooterProps } from '@/components/ui/ActionFooter';

import { PhoneSheet } from './PhoneSheet';

/**
 * What a host that opens the phone investment editor says while it has no editor to show:
 * it is still reading, a read failed, the row is gone or is read-only here. The editor's own
 * frame (a tall sheet with the heading and a line under it, a body, a footer) so the sheet
 * does not change shape when the editor replaces it.
 *
 * The footer is Close alone, full width, or Close beside the host's `confirm` (Retry, for a read
 * that failed and can be asked for again), written out where its press is. The body is the host's: its words, its link.
 * `headerClose` false is for a host whose footer holds the only Close.
 */
export function HostStateSheet({
    heading,
    subtitle,
    onClose,
    headerClose = true,
    confirm,
    children,
}: {
    heading: string;
    /** The line under the heading; nothing when absent or empty. */
    subtitle?: ReactNode;
    onClose: () => void;
    headerClose?: boolean;
    confirm?: ActionFooterProps['confirm'];
    children: ReactNode;
}) {
    const hasSubtitle = subtitle !== undefined && subtitle !== null && subtitle !== '' && subtitle !== false;
    return (
        <PhoneSheet
            ariaLabel={heading}
            header={(
                <div className="min-w-0">
                    <h2 className="truncate text-[1.0625rem] font-semibold leading-[1.3] text-text">{heading}</h2>
                    {hasSubtitle ? (
                        <p className="truncate text-[0.8125rem] leading-[1.3] text-text-muted">{subtitle}</p>
                    ) : null}
                </div>
            )}
            headerClose={headerClose}
            tall
            onClose={onClose}
            footer={(
                <ActionFooter
                    layout="stacked"
                    cancel={{ label: 'Close', onClick: onClose }}
                    confirm={confirm}
                />
            )}
        >
            {children}
        </PhoneSheet>
    );
}
