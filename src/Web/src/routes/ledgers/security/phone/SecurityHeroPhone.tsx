import type { RateUnavailable, SecurityDetail } from '@/lib/types';

import { StatGrid, type StatGridCell } from '../../phone/StatGrid';
import { securityHeroFigures } from '../securityFigures';
import { PhoneFigure } from './securityPhoneParts';

/**
 * A security's hero on a phone (ADR-0135): its name and asset class, then the five stats the
 * desktop's hero prints, in its order and words, as a two-column `StatGrid`: Latest price (with
 * "as of" under it), Total quantity, Cost basis (with the average per share under it), Market
 * value and Unrealized, red only when it prints as a loss, never green (ADR-0023 §H).
 *
 * The figures are `securityHeroFigures`', the same the desktop hero draws, so which one reads "no
 * rate" and which a dash is decided once. A "no rate" figure is a `NoRateButton` that opens the
 * sheet naming the pair, because a phone has no hover for the desktop's tooltip. The ticker is not
 * repeated here: the title bar's crumb carries it.
 */
export function SecurityHeroPhone({ detail, onNoRate }: {
    detail: SecurityDetail;
    onNoRate: (missing: readonly RateUnavailable[]) => void;
}) {
    const figures = securityHeroFigures(detail);
    const cells: StatGridCell[] = figures.stats.map((stat) => ({
        label: stat.label,
        value: (
            <span className={stat.tone === 'danger' ? 'text-state-danger' : undefined}>
                <PhoneFigure figure={stat.figure} onNoRate={onNoRate} />
            </span>
        ),
        note: stat.sublabel,
    }));
    return (
        <section aria-label="Security summary" className="space-y-3 px-4 pt-3">
            <div>
                <h2 className="text-xl font-semibold tracking-tight text-text">{figures.name}</h2>
                <p className="text-[0.6875rem] font-medium uppercase leading-4 tracking-wider text-text-subtle">
                    {figures.classLine}
                </p>
            </div>
            {/* Unframed: the desktop's hero figures are regular weight, which the framed grid's
                semibold (the reports' strips) is not. The box around them is this page's own. */}
            <div className="rounded border border-border bg-surface px-3 py-1.5">
                <StatGrid cells={cells} label="Security figures" />
            </div>
        </section>
    );
}
