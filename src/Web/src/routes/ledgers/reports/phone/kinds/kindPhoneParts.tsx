import type { ReactNode } from 'react';

import { Button } from '@/components/ui/Button';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import { errorMessage } from '@/lib/errorMessage';
import type { ReportSpec, SavedReport } from '@/types/report';

import { tapHint } from '../tapHint';

/**
 * What every phone report view takes (the contract with `ReportViewRouter`): the spec the report runs and
 * the patch that writes a control into the URL, and the saved report the router has read, if it has. The
 * kind's page model (`use<Kind>Report`) reads the same spec from the same URL and owns the same patch, so
 * a view given neither draws from its own: the router hands them over, a test or another caller need not.
 */
export interface KindPhoneProps {
    spec?: ReportSpec;
    onSpecChange?: (patch: Partial<ReportSpec>) => void;
    report?: SavedReport;
}

/** The report's body under the frame's header: the page's own side padding, and room under the last line. */
export function KindBody({ children }: { children: ReactNode }) {
    return <div className="flex flex-col gap-3 px-4 pb-6">{children}</div>;
}

/** A footnote at the phone's 13px, as the desktop's are 11px notes. */
export function Footnote({ children, className }: { children: ReactNode; className?: string }) {
    return <p className={cn('text-text-muted', PHONE_FIELD_TEXT.note, className)}>{children}</p>;
}

/** The hint over a figure that opens something: the desktop's "Click for ..." as "Tap for ...". */
export function TapHint({ hint }: { hint: string }) {
    return <Footnote>{tapHint(hint)}</Footnote>;
}

/**
 * The failure of a report that could not run: the desktop's words, in the desktop's red card (`ListError`),
 * the message at the left and a 48px Try again at the right.
 */
export function KindError({ message, onRetry }: { message: string; onRetry: () => void }) {
    return (
        <div className="flex items-center justify-between gap-3 rounded border border-state-danger/40 bg-state-danger-soft p-4">
            <p role="alert" className="min-w-0 text-sm text-state-danger">{message}</p>
            <Button type="button" variant="secondary" size="touch" className="shrink-0" onClick={onRetry}>Try again</Button>
        </div>
    );
}

/**
 * What a report body says before it has a figure to draw, in the desktop's order: nothing while it runs
 * (the frame's run status says it), the failure with Try again, the sentence for an answer with nothing in
 * it, and otherwise the body.
 */
export function KindStates({ running, failed, error, onRetry, emptyText, children }: {
    running: boolean;
    failed: boolean;
    error: unknown;
    onRetry: () => void;
    /** The sentence for an empty answer, or null when there is something to draw. */
    emptyText: ReactNode | null;
    children: ReactNode;
}) {
    if (running) return null;
    if (failed) return <KindError message={errorMessage(error, 'Could not run the report.')} onRetry={onRetry} />;
    if (emptyText !== null) return <p className={cn('text-text-muted', PHONE_FIELD_TEXT.note)}>{emptyText}</p>;
    return <>{children}</>;
}
