import type { ReactNode } from 'react';

import { LinkButton } from '@/components/ui/CheckList';
import { cn } from '@/lib/cn';
import { errorMessage } from '@/lib/errorMessage';
import type { RateUnavailable } from '@/lib/types';

import { NoRateButton } from '../../register/investment/phone/NoRate';
import type { Figure } from '../securityFigures';

/**
 * A printed figure on a phone: its text, or, where it waits on a rate the ledger lacks, the "no
 * rate" button that opens the sheet naming the pair (the desktop's `FigureText` keeps that in a
 * tooltip, which a phone has no hover for).
 */
export function PhoneFigure({ figure, onNoRate }: {
    figure: Figure;
    onNoRate: (missing: readonly RateUnavailable[]) => void;
}) {
    return 'noRate' in figure ? <NoRateButton missing={figure.noRate} onOpen={onNoRate} /> : <>{figure.text}</>;
}

/** What a tab or the page says while its first read is on its way: the desktop's word, in a card. */
export function PhoneLoading() {
    return (
        <div className="rounded border border-border bg-surface px-3 py-2.5">
            <p className="text-sm text-text-subtle">Loading…</p>
        </div>
    );
}

/** A read that failed with nothing to show: the desktop's panel, with the server's sentence. */
export function PhoneReadError({ error, fallback }: { error: unknown; fallback: string }) {
    return (
        <div className="rounded border border-state-danger/40 bg-state-danger-soft px-3 py-2.5">
            <p role="alert" className="text-sm text-state-danger">{errorMessage(error, fallback)}</p>
        </div>
    );
}

/**
 * The foot of a list whose pages are still arriving (ADR-0135). The desktop says
 * how far the load has come in its toolbar ("Loading…" with how many of how many); a phone list has no toolbar
 * beside its rows, so the line stands at the end of what has landed.
 */
export function LoadingMore() {
    return <p className="px-4 py-3 text-center text-[0.8125rem] text-text-muted">Loading more…</p>;
}

/**
 * The strip a list shows when its rest could not be loaded, with the desktop's words and its
 * Try again at a 44px target.
 */
export function PagingError({ error, fallback, onRetry }: {
    error: unknown;
    fallback: string;
    onRetry: () => void;
}) {
    return (
        <div role="alert" className="flex items-center gap-2 text-[0.8125rem] text-state-danger">
            <span className="min-w-0 flex-1">{errorMessage(error, fallback)}</span>
            <LinkButton touch onClick={onRetry}>Try again</LinkButton>
        </div>
    );
}

/** One fact of a `FactList`: its label, its figure, and whether the figure draws as a loss. */
export interface Fact {
    readonly label: string;
    readonly value: ReactNode;
    /** A loss is red (a gain stays the text colour, never green: ADR-0023 §H). */
    readonly loss?: boolean;
}

/**
 * Labelled figures down a card: the label at the left in the muted colour, the figure at the right
 * in mono. A figure is never cut (`whitespace-nowrap`), so a long or negative figure reads whole at any width.
 */
export function FactList({ facts }: { facts: readonly Fact[] }) {
    return (
        <dl className="space-y-0.5 text-sm">
            {facts.map((f) => (
                <div key={f.label} className="flex items-baseline justify-between gap-4">
                    <dt className="flex-none text-text-muted">{f.label}</dt>
                    <dd className={cn('min-w-0 whitespace-nowrap text-right font-mono tabular-nums', f.loss === true && 'text-state-danger')}>
                        {f.value}
                    </dd>
                </div>
            ))}
        </dl>
    );
}

/** A list card's frame: the border, surface and padding every security card shares. */
export function CardFrame({ children, className }: { children: ReactNode; className?: string }) {
    return (
        <div className={cn('rounded border border-border bg-surface px-3 py-2.5', className)}>
            {children}
        </div>
    );
}
