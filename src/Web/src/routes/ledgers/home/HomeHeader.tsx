import type { MutableRefObject } from 'react';

import { LedgerConversionNote } from '@/components/LedgerConversionNote';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { formatRelative } from '@/lib/ledgerOperationDisplay';
import { cn } from '@/lib/cn';

import { checkedSentence } from './attention';
import type { WidgetKey } from './dashboardCatalog';
import { useHome } from './homeContext';
import { longDay, useAttentionModel } from './useAttentionModel';

/**
 * The page header: "Overview", the reader's role when it limits them, Customise, and
 * the attention sentence — the day, then what is broken and what is waiting, each
 * phrase a link to the widget that lists it (or, when that widget is hidden, the page
 * that does). Its horizons are fixed, so editing a widget never changes it.
 */
export function HomeHeader({ visible, onCustomise, customiseRef, customiseDisabled, customisePending, showCustomise }: {
    /** The widgets currently on screen, so a phrase can move focus to its list. */
    visible: ReadonlySet<WidgetKey>;
    onCustomise: () => void;
    /** Customise, which takes focus when the edit it starts ends. */
    customiseRef: MutableRefObject<HTMLButtonElement | null>;
    /** The stored layout failed to load, so nothing may be written over it. */
    customiseDisabled: boolean;
    /** The stored layout is still being read: Customise waits on it. */
    customisePending: boolean;
    showCustomise: boolean;
}) {
    const home = useHome();
    return (
        <header className="space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <h1 className="text-xl font-semibold tracking-tight">Overview</h1>
                <div className="flex items-center gap-2">
                    {home.canEdit ? null : (
                        <span className="rounded-full bg-chip-neutral px-2 py-0.5 text-xs font-medium text-chip-neutral-text">View only</span>
                    )}
                    {showCustomise ? (
                        <Button ref={customiseRef} variant="secondary" size="sm" onClick={onCustomise} disabled={customiseDisabled} pending={customisePending}>Customise</Button>
                    ) : null}
                </div>
            </div>
            <AttentionSentence visible={visible} />
            {/* The one ledger-level note on converted totals (ADR-0114 D7). */}
            <LedgerConversionNote ledgerId={home.ledgerId} />
        </header>
    );
}

function AttentionSentence({ visible }: { visible: ReadonlySet<WidgetKey> }) {
    const model = useAttentionModel(visible);
    const { phrases, failures, focusOr } = model;

    if (model.pending) {
        return (
            <div className="flex items-center gap-2 text-sm text-text-muted">
                <span>{longDay(model.today)}</span>
                <Skeleton className="h-control-20px w-fixed-320px max-w-full" />
            </div>
        );
    }

    const phraseClass = (tone?: string) => cn(
        'rounded-sm underline-offset-2 hover:underline hover:decoration-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
        tone ?? 'text-text',
    );

    return (
        <>
            {/* Wide: one sentence. */}
            <p className="hidden flex-wrap items-center gap-x-2 gap-y-1 text-sm text-text-muted @2xl/page:flex">
                <span>{longDay(model.today)}</span>
                {phrases.map((p) => (
                    <span key={p.key} className="inline-flex items-center gap-2">
                        <span aria-hidden>·</span>
                        <button type="button" onClick={focusOr(p.widget, p.go)} className={phraseClass(p.tone)}>{p.content}</button>
                    </span>
                ))}
                {failures.map((f) => (
                    <span key={f.key} className="inline-flex items-center gap-2">
                        <span aria-hidden>·</span>
                        <span>Couldn&apos;t check {f.what}</span>
                        <Button variant="link" size="xs" onClick={f.retry}>Retry</Button>
                    </span>
                ))}
                {model.quiet ? (
                    <span>
                        · Nothing needs you today. Checked: {model.oldestSync ? `oldest feed sync ${formatRelative(model.oldestSync)} · ` : ''}
                        {model.checked}
                    </span>
                ) : null}
            </p>
            {/* Narrow: a list of rows big enough to tap. */}
            <div className="flex flex-col text-sm @2xl/page:hidden">
                <span className="text-text-muted">{longDay(model.today)}</span>
                {phrases.map((p) => (
                    <button
                        key={p.key}
                        type="button"
                        onClick={focusOr(p.widget, p.go)}
                        className={cn('flex h-control-44px items-center justify-between', phraseClass(p.tone))}
                    >
                        <span className="inline-flex items-center">{p.content}</span>
                        <span aria-hidden className="text-accent">→</span>
                    </button>
                ))}
                {failures.map((f) => (
                    <span key={f.key} className="flex h-control-44px items-center justify-between text-text-muted">
                        Couldn&apos;t check {f.what}
                        <Button variant="link" size="xs" onClick={f.retry}>Retry</Button>
                    </span>
                ))}
                {model.quiet ? <span className="text-text-muted">Nothing needs you today. {checkedSentence(model.consistency)}.</span> : null}
            </div>
        </>
    );
}
