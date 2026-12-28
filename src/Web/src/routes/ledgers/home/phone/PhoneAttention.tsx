import { Skeleton } from '@/components/ui/Skeleton';
import { cn } from '@/lib/cn';

import { checkedSentence } from '../attention';
import type { WidgetKey } from '../dashboardCatalog';
import { longDay, useAttentionModel } from '../useAttentionModel';
import { PhoneTextButton } from './phoneParts';

/**
 * The Overview's attention sentence on a phone: always the narrow form the desktop
 * draws below its wide breakpoint, whatever the width, so a landscape phone keeps it (ADR-0134 H6).
 * The day as a muted line, then a 44px tap row for each thing that needs the reader (its phrase
 * and an accent arrow, a link to the widget that lists it), then a row per check that could not
 * be made with a 44x44 Retry, then the quiet line when there is nothing. The model is the
 * desktop header's own (`useAttentionModel`), so the two cannot disagree.
 *
 * @param visible The widgets on screen, so a phrase moves focus to its list, or goes to the page
 * that lists it when the widget is hidden.
 */
export function PhoneAttention({ visible }: { visible: ReadonlySet<WidgetKey> }) {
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

    return (
        <div className="flex flex-col text-sm">
            <span className="text-text-muted">{longDay(model.today)}</span>
            {phrases.map((p) => (
                <button
                    key={p.key}
                    type="button"
                    onClick={focusOr(p.widget, p.go)}
                    className={cn(
                        'flex h-control-44px items-center justify-between rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                        p.tone ?? 'text-text',
                    )}
                >
                    <span className="inline-flex items-center">{p.content}</span>
                    <span aria-hidden className="text-accent">→</span>
                </button>
            ))}
            {failures.map((f) => (
                <span key={f.key} className="flex h-control-44px items-center justify-between text-text-muted">
                    Couldn&apos;t check {f.what}
                    {/* End-aligned: the word sits at the row's right edge. */}
                    <PhoneTextButton className="justify-end" onClick={f.retry}>Retry</PhoneTextButton>
                </span>
            ))}
            {model.quiet ? <span className="text-text-muted">Nothing needs you today. {checkedSentence(model.consistency)}.</span> : null}
        </div>
    );
}
