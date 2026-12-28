import type { ReactNode } from 'react';

import { Panel, PanelBody, PanelHead } from '@/components/ui/Panel';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import type { BudgetCategoryRow, BudgetProgress, RateUnavailable } from '@/lib/types';

import { Money } from '../../home/Money';
import { DesktopOnlyNote } from '../../phone/DesktopOnlyNote';
import { NoRateButton } from '../../register/investment/phone/NoRate';
import type { BudgetTree } from '../budgetTree';
import { fillLabel, unsetLabel, type UsualSpan } from '../usualSpan';
import { CategoryCard } from './CategoryCard';

const NOTE = cn('text-text-muted', PHONE_FIELD_TEXT.note);

/**
 * The "By category" panel of the phone Budget (ADR-0135 D3, D4): the caption that says what an
 * unset target is, the note that the month's fills are drawn on the desktop layout (owner or
 * editor only: a viewer is offered no fill on either layout), the over-target sentence, a card per
 * category with its sub-categories nested in place, and the Total.
 *
 * The tree is the desktop's (`budgetTree`): roots in the API's order, children by spend, one bar scale.
 * Many cards can be open at once; each level nests 12px further in, with no cap. A tap on a card opens
 * its sheet, and the toggle only shows or hides its sub-categories.
 */
export function ByCategoryPanel({
    data,
    tree,
    span,
    monthName,
    canEdit,
    hot,
    accountPaths,
    systemIds,
    expanded,
    onToggle,
    onOpen,
    onNoRate,
}: {
    data: BudgetProgress;
    tree: BudgetTree;
    span: UsualSpan;
    /** The month as the captions name it ("December 2026"). */
    monthName: string;
    canEdit: boolean;
    /** The rows over their mark, for the sentence under the head. */
    hot: readonly BudgetCategoryRow[];
    accountPaths: ReadonlyMap<string, string>;
    systemIds: ReadonlySet<string>;
    expanded: ReadonlySet<string>;
    onToggle: (categoryId: string) => void;
    onOpen: (categoryId: string) => void;
    onNoRate: (missing: readonly RateUnavailable[]) => void;
}) {
    const currency = data.currencyCode;
    const missing = data.rateUnavailable ?? [];

    const cards = (rows: readonly BudgetCategoryRow[], depth: number): ReactNode =>
        rows.map((row) => {
            const kids = tree.childrenOf.get(row.categoryId) ?? [];
            const open = expanded.has(row.categoryId);
            return (
                <div key={row.categoryId}>
                    <CategoryCard
                        row={row}
                        depth={depth}
                        kidCount={kids.length}
                        open={open}
                        currency={currency}
                        scaleMax={tree.scaleMax}
                        isSystem={systemIds.has(row.categoryId)}
                        onToggle={() => onToggle(row.categoryId)}
                        onOpen={() => onOpen(row.categoryId)}
                    />
                    {open ? cards(kids, depth + 1) : null}
                </div>
            );
        });

    return (
        <Panel>
            <PanelHead className="flex-col items-start justify-start gap-0.5">
                <h2 className="font-medium">By category</h2>
                <p className={NOTE}>{unsetLabel(span, monthName)}</p>
            </PanelHead>
            {canEdit ? (
                <div className="border-b border-border/40 px-4 py-3">
                    <DesktopOnlyNote sentence={`Copy last month and ${fillLabel(span)} on the desktop layout.`} />
                </div>
            ) : null}
            {/* The hero is an aggregate and can look calm while one category runs hot and another
                runs cool, cancelling out. Saying so in words is cheaper than a chart that cannot. */}
            {hot.length > 0 ? (
                <p className={cn('border-b border-border/40 px-4 py-2', NOTE)}>
                    <span className="font-medium text-state-danger">
                        {hot.length} {hot.length === 1 ? 'category is' : 'categories are'} over target
                    </span>
                    {' — '}
                    {hot.slice(0, 3).map((r) => accountPaths.get(r.categoryId) ?? r.name).join(', ')}
                    {hot.length > 3 ? ` and ${hot.length - 3} more` : ''}.
                </p>
            ) : null}
            <PanelBody className="p-0">
                {cards(tree.roots, 0)}
                <div className="px-4 py-3">
                    <div className="flex items-baseline justify-between gap-3 text-base">
                        <span className="font-medium">Total</span>
                        {/* A total that needs a missing rate reads "no rate", as on the hero (ADR-0114 D9). */}
                        {data.actualTotal === null && missing.length > 0 ? (
                            <NoRateButton missing={missing} onOpen={onNoRate} />
                        ) : (
                            <Money amount={data.actualTotal} currency={currency} tone="fixed" className="font-bold" />
                        )}
                    </div>
                    <p className={cn('mt-0.5', NOTE)}>
                        {data.scheduledTotal !== 0 ? (
                            <>
                                incl. <Money amount={data.scheduledTotal} currency={currency} tone="fixed" rateUnavailable={missing} className="font-normal text-text-muted" /> scheduled
                                {' · '}
                            </>
                        ) : null}
                        {data.typicalTotal === null && missing.length === 0
                            ? 'no history'
                            : <>usually <Money amount={data.typicalTotal} currency={currency} tone="fixed" rateUnavailable={missing} className="font-normal text-text-muted" /></>}
                    </p>
                </div>
            </PanelBody>
        </Panel>
    );
}
