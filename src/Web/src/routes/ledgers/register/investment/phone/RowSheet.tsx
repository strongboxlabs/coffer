import type { ReactNode } from 'react';

import type { ContextMenuItem } from '@/components/ui/ContextMenu';
import { cn } from '@/lib/cn';
import { otherLegWords } from '@/lib/registerRowFacts';
import type { InvestmentRow } from '@/lib/types';

import { ActionChip } from '../../strategies/ActionChip';
import type { InvestmentRowFacts } from '../../strategies/investmentRowFacts';
import { PhoneSheet } from './PhoneSheet';

/**
 * What a row says about itself that the desktop keeps in tooltips: where it came from
 * (with the merge note), what sync detected on a hint row, which way a transfer's other
 * leg moved, and why a row is read-only. A sheet has no hover, so it is printed.
 */
function Detail({ txn, facts }: { txn: InvestmentRow; facts: InvestmentRowFacts }) {
    const transfer = facts.accounts?.transfer ?? null;
    const otherLeg = transfer?.otherLeg ?? null;
    const noteClass = 'mt-0.5 text-[0.8125rem] text-text-muted';
    return (
        <>
            {facts.action.kind === 'hint' ? (
                <div className={noteClass}>{facts.action.detectedText}</div>
            ) : null}
            {otherLeg !== null && transfer !== null && txn.transferAmount != null ? (
                <div className={noteClass}>
                    {otherLegWords(txn.transferAmount, txn.amount)} {transfer.label}
                    {' · '}
                    <span className="font-mono">{otherLeg.figure}</span>
                </div>
            ) : null}
            {facts.readOnlyBadge !== null ? (
                <div className="mt-1.5 rounded border border-border bg-surface-muted px-2.5 py-2 text-[0.8125rem] text-text">
                    {facts.readOnlyBadge.sentence}
                </div>
            ) : null}
        </>
    );
}

/**
 * A sheet's list of actions: the row menu's items in its own order and words, each at least
 * 52px tall, text only, faded when it cannot be taken. An item the row cannot take (an
 * Accept that is not ready) shows why beneath its name, the line the desktop keeps as its
 * title; a touch screen has no hover to read it. A disabled item is `aria-disabled`, never
 * native `disabled`, so a tap on it is heard and does nothing.
 *
 * Choosing an item hands it to the caller (`onChoose`). The list is the row sheet's and the
 * generic actions sheet's alike (`routes/ledgers/phone/ActionsSheet.tsx`), so the two cannot
 * differ in size, order, or the look of a disabled item.
 */
export function SheetItemList({
    items,
    onChoose,
}: {
    items: readonly ContextMenuItem[];
    onChoose: (item: ContextMenuItem) => void;
}) {
    return (
        <ul>
            {items.map((item) => (
                <li key={item.id}>
                    <button
                        type="button"
                        aria-disabled={item.disabled === true ? true : undefined}
                        onClick={() => {
                            if (item.disabled === true) return;
                            onChoose(item);
                        }}
                        className={cn(
                            'flex min-h-fixed-52px w-full items-center border-b border-border/50 px-4 py-1.5 text-left text-base',
                            // The register's menu item: text only, faded when it cannot be taken.
                            item.disabled === true && 'opacity-50',
                            item.danger === true ? 'text-state-danger' : 'text-text',
                        )}
                    >
                        <span className="min-w-0 flex-1">
                            <span className="block">{item.label}</span>
                            {item.disabled === true && item.title ? (
                                <span className="block whitespace-pre-line text-[0.8125rem] text-text-muted">
                                    {item.title}
                                </span>
                            ) : null}
                        </span>
                    </button>
                </li>
            ))}
        </ul>
    );
}

/**
 * The frame of a row's sheet, whatever the row: a `header` the caller draws (a row's facts),
 * named by `ariaLabel`, over the items (`SheetItemList`). A bank row, an investment row and
 * a widget's menu are the same sheet with another header (or, for a menu with no facts, a
 * plain `title`).
 */
export function RowSheetFrame({
    ariaLabel,
    title,
    header,
    items,
    onChoose,
    onClose,
}: {
    /** Names the dialog when the header is drawn by the caller. */
    ariaLabel?: string;
    /** A plain heading in place of a drawn header. */
    title?: string;
    header?: ReactNode;
    items: readonly ContextMenuItem[];
    onChoose: (item: ContextMenuItem) => void;
    onClose: () => void;
}) {
    return title !== undefined ? (
        <PhoneSheet title={title} onClose={onClose}>
            <SheetItemList items={items} onChoose={onChoose} />
        </PhoneSheet>
    ) : (
        <PhoneSheet ariaLabel={ariaLabel} header={header} onClose={onClose}>
            <SheetItemList items={items} onChoose={onChoose} />
        </PhoneSheet>
    );
}

/**
 * A tapped investment card's sheet. Its header is the card's facts (action, signed Amount,
 * date and provenance, and the detail above); its list is the row menu's items for the reader
 * (all of them for one who may change the ledger, the two that read for a viewer), in the
 * menu's own order and words, each at least 52px tall. An item the row cannot take (an
 * Accept that is not ready) shows why beneath its name, the line the desktop keeps as its
 * title.
 *
 * Choosing an item hands it to the page (`onChoose`), which closes the sheet and then
 * runs the item, the order the desktop menu keeps.
 */
export function RowSheet({
    txn,
    facts,
    items,
    onChoose,
    onClose,
}: {
    txn: InvestmentRow;
    facts: InvestmentRowFacts;
    items: readonly ContextMenuItem[];
    onChoose: (item: ContextMenuItem) => void;
    onClose: () => void;
}) {
    return (
        <RowSheetFrame
            ariaLabel={`Actions for ${facts.date}`}
            header={(
                <div className="min-w-0 py-1">
                    <div className="flex items-baseline gap-2">
                        <ActionChip
                            action={facts.action}
                            hintTitle={facts.action.kind === 'hint' ? facts.action.detectedText : ''}
                            className="flex-none font-sans text-[0.8125rem]"
                        />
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
                    </div>
                    <Detail txn={txn} facts={facts} />
                </div>
            )}
            items={items}
            onChoose={onChoose}
            onClose={onClose}
        />
    );
}
