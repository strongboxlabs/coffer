import type { InvestmentRow } from '@/lib/types';
import { Chip } from '@/components/ui/Chip';
import { ProvenanceIcon } from '@/components/register/ProvenanceIcon';
import {
    accountFacts,
    actionFact,
    amountFact,
    checkMarkerFact,
    formatInvestmentAction,
    securityFact,
    securityLabel,
    taxDateFact,
} from './investmentRowFacts';
import { ActionChip } from './ActionChip';
import { renderAccountChip } from './bankStrategy';
import { renderRowMemo, renderRowTags } from './rowNotes';

// The words and flags every rule below decides live in `./investmentRowFacts`; this file
// draws them. Re-exported so the importers of these two stay where they were.
export { formatInvestmentAction, securityLabel };

/**
 * Investment-register cell renderers (slice A1.c / A1.d). Consumed
 * directly by <c>InvestmentRow</c> (the investment register renders
 * its own row component rather than going through a shared dispatch).
 *
 * Slot layout (9-column grid — see `../investment/columns.ts`):
 *   1 status     2 checkbox    3 date + tax date   4 Action chip + check#
 *   5 Description (payee + memo)
 *   6 Category | Transfer (line 1)  ·  Fee category (line 2)  ·  Tags (line 3)
 *   7 Security · Shares @ Price            ← new vs bank
 *   8 Amount + fee subtitle
 *   9 Cash balance
 *
 * Multi-posting headers (Buy+Fee, Reinvest, BuyXfr / SellXfr /
 * DividendXfr, Misc with fee) get aggregated to ONE row upstream in the
 * register's displayRows pipeline — these renderers render the
 * aggregated facts. Slot 6 splits the line-1 "category" leg from
 * the line-1 "transfer" leg so DividendXfr-style rows can show both
 * sides side-by-side (income category | transfer destination); the
 * fee leg always lives on line 2.
 */

export const investmentStrategy = {
    renderDateSubLabel(txn: InvestmentRow) {
        // Tax date, same as the bank register: line 2 of the date cell belongs to
        // the date. MD's investment-specific check_number markers (Auto / EXfr /
        // Xfr / numeric) hang off the Action chip instead, where
        // they read as what they are — a qualifier on the action, not on the date.
        return taxDateFact(txn);
    },

    renderActionSubLabel(txn: InvestmentRow) {
        // MD's investment check_number markers: Auto / EXfr / Xfr, or a plain
        // cheque number. Displaced from the date cell by the tax date.
        return checkMarkerFact(txn);
    },

    renderSlot4(txn: InvestmentRow, opts?: {
        markUnset?: boolean;
        /** Drawn away from the register (a home list), where no double-click
         *  opens the editor: the hint's title names only what was detected. */
        outsideRegister?: boolean;
    }) {
        // The action's word, the sync hint's, or neither (Mig 108 / ADR-0036, ADR-0031
        // Phase 3d.2): decided in investmentRowFacts.
        const action = actionFact(txn);
        // ADR-0028 (2026-10-21): on txn and split-parent rows an unset action
        // is still a chip — the same neutral one, reading "—" — so the chip
        // line never collapses and the check# always sits on line 2. Split
        // legs carry no check# line and keep their blank cell.
        if (action.kind === 'unset' && !opts?.markUnset) return '';
        return (
            <ActionChip
                action={action}
                hintTitle={action.kind === 'hint'
                    ? action.detectedText + (opts?.outsideRegister ? '' : ' · double-click to review + confirm')
                    : ''}
                className="font-sans"
            />
        );
    },

    renderSlot5(txn: InvestmentRow, accountPaths?: ReadonlyMap<string, string>) {
        // Description = payee (bold) + memo (subtitle). Same shape
        // as bank rows; investment txns rarely populate both
        // distinctly but when they do (e.g. user-added context on
        // an imported MD dividend) both lines show. The memo is the one
        // this register shows — the event's on its own brokerage, with the
        // inherited marker on a row that shows the other side's.
        // Mig 107: leading provenance icon (online / file / manual +
        // merge-winner overlay), matching the bank register.
        return (
            <>
                <span className="flex items-center gap-1.5 truncate font-medium">
                    <ProvenanceIcon
                        origin={txn.origin}
                        providerKey={txn.providerKey}
                        isMergeWinner={txn.isMergeWinner}
                    />
                    <span className="truncate">
                        {txn.payee ?? <span className="text-text-subtle">—</span>}
                    </span>
                </span>
                {renderRowMemo(txn, accountPaths)}
            </>
        );
    },

    renderSlot6(
        txn: InvestmentRow,
        accountPaths: ReadonlyMap<string, string> | undefined,
        /** The ledger's system category ids: their chip is neutral. */
        systemCategoryIds: ReadonlySet<string>,
    ) {
        // Slot 6 — up to three chips across two visual lines:
        //
        //   Line 1: category chip + transfer chip, side-by-side. Both
        //           chips render only when populated; DividendXfr-style rows
        //           with income + transfer destination show BOTH, solo
        //           Dividend / Xfr / Misc-exp show ONE, solo Buy / Sell show
        //           nothing (Holdings sibling is stripped upstream).
        //   Line 2: fee chip — fee posting's counterparty (typically
        //           "Investment Fees"). Only rendered when present.
        //
        // No em-dash placeholders: an empty slot stays visually empty. The
        // chips, their colours and the early-out are investmentRowFacts'
        // `accountFacts`: tags can be the ONLY thing in this cell.
        const facts = accountFacts(txn, accountPaths, systemCategoryIds);
        if (facts === null) return null;
        const { category, transfer, fee } = facts;

        return (
            <>
                {(category !== null || transfer !== null) ? (
                    <span className="flex min-w-0 items-center gap-2">
                        {category !== null ? (
                            <Chip
                                variant={category.variant}
                                className="min-w-0 max-w-full truncate"
                                title={category.label ?? undefined}
                            >
                                <span className="truncate">
                                    {category.label}
                                </span>
                            </Chip>
                        ) : null}
                        {/* An Xfr, BuyXfr, SellXfr or DividendXfr between currencies
                            shows the transfer account's own amount after its chip, as
                            the bank register does (ADR-0114 D14, ADR-0028 Slot 6). */}
                        {transfer !== null ? renderAccountChip({
                            variant: transfer.variant,
                            label: transfer.label,
                            chipClassName: 'min-w-0 max-w-full truncate',
                            otherAmount: txn.transferAmount,
                            otherCurrency: txn.transferCurrencyCode,
                            amount: txn.amount,
                        }) : null}
                    </span>
                ) : null}
                {fee !== null ? (
                    <Chip
                        variant={fee.variant}
                        className="max-w-full truncate"
                        title={fee.label ?? undefined}
                    >
                        <span className="truncate">{fee.label}</span>
                    </Chip>
                ) : null}
                {/* Tags wrap beneath the account chips, in the same cell and the
                    same order as the bank register's category · tags column —
                    one set per event, since the aggregator collapses an
                    investment event's legs into a single row. */}
                {renderRowTags(txn, accountPaths)}
            </>
        );
    },

    renderSlot7(
        txn: InvestmentRow,
        /** The register's account currency: the price the trade was made at
         *  is the brokerage's, as its amount is. */
        currency: string,
    ) {
        // Security cell. Line 1: `TICKER · Name` (or just Name when
        // ticker is null). Line 2: `N sh @ <price>` when the row
        // carries qty + price, in the account's currency. Empty cell
        // for actions with no security (Xfr / Misc).
        const security = securityFact(txn, currency);
        if (security === null) return null;

        return (
            <>
                <span className="block truncate font-medium" title={security.label}>
                    {security.label}
                </span>
                {security.sharesAtPrice !== null ? (
                    <span className="block truncate text-[0.6875rem] text-text-muted">
                        {security.sharesAtPrice}
                    </span>
                ) : null}
            </>
        );
    },

    renderAmountSubtitle(
        txn: InvestmentRow,
        /** The register's account currency, the one the Amount above is in. */
        currency: string,
    ) {
        // The fee or the settled figure, whichever the Amount does not already imply
        // (investmentRowFacts' `amountFact` holds the rule and its reasons).
        const subtitle = amountFact(txn, currency).subtitle;
        if (subtitle === null) return null;
        return (
            <span className="block text-right text-[0.6875rem] text-text-muted">
                {subtitle.text}
            </span>
        );
    },
};
