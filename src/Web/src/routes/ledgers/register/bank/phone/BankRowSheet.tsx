import type { ContextMenuItem } from '@/components/ui/ContextMenu';
import { cn } from '@/lib/cn';

import { RowSheetFrame } from '../../investment/phone/RowSheet';
import type { BankRowFacts } from '../../strategies/bankRowFacts';

/**
 * A tapped bank card's sheet. Its header is the card's facts: the payee over the signed
 * Amount, the date with where the row came from and its check number, and the counterparty
 * as the desktop prints it (the full path; across currencies, which way the money moved for
 * the other account and its figure, the sentence the desktop keeps as the figure's title).
 * A read-only row prints the sentence that names where it is edited, which the desktop keeps
 * in the badge's title. There is no reason line for a needs-review row: the desktop has no
 * string that says why, and the Accept item is what the card's "Needs review" words lead to.
 *
 * Its list is the row menu's items for the reader (all of them for one who may change the
 * ledger, the two that read for a viewer), in the menu's own order and words, each at least
 * 52px tall (`RowSheetFrame`, shared with the investment register). Choosing an item hands it
 * to the page (`onChoose`), which closes the sheet and then runs the item, the order the
 * desktop menu keeps.
 *
 * `splitCount` names a split parent's header line ("3 splits") in place of a counterparty: a
 * split has N of them.
 */
export function BankRowSheet({
    facts,
    splitCount,
    items,
    onChoose,
    onClose,
}: {
    facts: BankRowFacts;
    splitCount?: number;
    items: readonly ContextMenuItem[];
    onChoose: (item: ContextMenuItem) => void;
    onClose: () => void;
}) {
    const counterparty = facts.counterparty;
    const noteClass = 'mt-0.5 text-[0.8125rem] text-text-muted';
    return (
        <RowSheetFrame
            ariaLabel={`Actions for ${facts.date}`}
            header={(
                <div className="min-w-0 py-1">
                    <div className="flex items-baseline gap-2">
                        <span className="min-w-0 flex-1 truncate font-medium text-text">
                            {facts.payee ?? <span className="text-text-subtle">—</span>}
                        </span>
                        <span
                            className={cn(
                                'ml-auto flex-none font-mono text-[0.9375rem] tabular-nums',
                                // As the register's Amount: a debit is red, and a scheduled row
                                // drops the red for the subtle italic of the whole row.
                                facts.scheduled
                                    ? 'italic text-text-subtle'
                                    : facts.amount.negative ? 'text-state-danger' : 'text-text',
                            )}
                        >
                            {facts.amount.text}
                        </span>
                    </div>
                    <div className="mt-0.5 truncate text-[0.8125rem] text-text-muted">
                        {facts.date} · {facts.provenance}
                        {facts.checkNumber !== null ? ` · #${facts.checkNumber}` : ''}
                    </div>
                    {splitCount !== undefined ? (
                        <div className={noteClass}>{splitCount} splits</div>
                    ) : counterparty !== null ? (
                        <div className={noteClass}>
                            {counterparty.otherLeg !== null
                                ? counterparty.otherLeg.title
                                : counterparty.label}
                        </div>
                    ) : null}
                    {facts.readOnlyBadge !== null ? (
                        <div className="mt-1.5 rounded border border-border bg-surface-muted px-2.5 py-2 text-[0.8125rem] text-text">
                            {facts.readOnlyBadge.sentence}
                        </div>
                    ) : null}
                </div>
            )}
            items={items}
            onChoose={onChoose}
            onClose={onClose}
        />
    );
}
