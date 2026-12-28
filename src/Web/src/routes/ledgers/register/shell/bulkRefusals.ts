// The sentences that say why a bulk action on a register is refused, one set per
// register. A selection that includes a read-only row (a split's counter-side, an
// investment event's counterpart) is acted on by none of them but Move: the row's
// canonical owner is another register. One module so every surface that offers these
// actions, however it shows a refusal (a button's title, a message on a tap), says the
// same thing. The bank register has its own wording (it also names the investment
// header) and Move's own refusal, which an investment-owned row alone brings.
// Pure module (no React).

/** Delete's title when nothing refuses it. */
export const INVESTMENT_BULK_DELETE_TITLE = 'Delete the active selection';

export const INVESTMENT_BULK_REFUSALS = {
    delete: 'Selection includes rows whose canonical owner is elsewhere (split counter-side). Delete those from the source register.',
    accept: 'Selection includes rows whose canonical owner is elsewhere (split counter-side). Accept those from the source register.',
    unhide: 'Selection includes rows whose canonical owner is elsewhere (split counter-side). Unhide those from the source register.',
    move: 'Selection includes a split counter-side whose canonical owner is elsewhere. Move it from the source register.',
    edit: 'Selection includes a split counter-side whose canonical owner is elsewhere. Edit it from the source register.',
} as const;

/** The bulk actions an investment selection can refuse. */
export type InvestmentBulkAction = keyof typeof INVESTMENT_BULK_REFUSALS;

/**
 * The title Delete carries: the refusal when the selection includes a read-only row,
 * else the plain description.
 */
export function bulkDeleteTitle(selectionHasReadOnly: boolean): string {
    return selectionHasReadOnly
        ? INVESTMENT_BULK_REFUSALS.delete
        : INVESTMENT_BULK_DELETE_TITLE;
}

/** Delete's title on the bank register when nothing refuses it. */
export const BANK_BULK_DELETE_TITLE = 'Delete the active selection';

/**
 * The bank register's refusals. Delete, Accept, Unhide and Edit are refused for a selection
 * that includes a read-only row (an investment event's counterpart or a split's
 * counter-side). Move is refused for a different reason: an investment-owned row on a
 * non-category register, where moving the brokerage's own leg would strand its holdings.
 * A read-only split line alone does not refuse Move (`bankRegisterModel.moveRefusal`).
 */
export const BANK_BULK_REFUSALS = {
    delete: 'Selection includes rows whose canonical owner is elsewhere (investment header, or split counter-side). Delete those from the source register.',
    accept: 'Selection includes rows whose canonical owner is elsewhere (investment header, or split counter-side). Accept those from the source register.',
    unhide: 'Selection includes rows whose canonical owner is elsewhere (investment header, or split counter-side). Unhide those from the source register.',
    move: 'Selection includes an investment transaction. Moving its leg off the brokerage would leave the holdings behind — recategorise it from the category\'s register instead.',
    edit: 'Selection includes rows whose canonical owner is elsewhere (investment header, or split counter-side). Edit those from the source register.',
} as const;

/** The bulk actions a bank selection can refuse. */
export type BankBulkAction = keyof typeof BANK_BULK_REFUSALS;

/** The title the bank register's Delete carries: the refusal when the selection includes
 *  a read-only row, else the plain description. */
export function bankBulkDeleteTitle(selectionHasReadOnly: boolean): string {
    return selectionHasReadOnly ? BANK_BULK_REFUSALS.delete : BANK_BULK_DELETE_TITLE;
}
