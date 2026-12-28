import { BANK_COLS } from '../strategies/bankStrategy';

/**
 * Bank-register column template + bank-specific row helpers.
 *
 * `BANK_COLS` is the canonical grid template (defined in
 * `../strategies/bankStrategy`); it's re-exported here so the page,
 * the row components, and the column header strip share one import
 * the same way the investment register shares `INVESTMENT_REGISTER_COLS`.
 *
 * The register-wide status helpers (`resolveRowStatus`, `isScheduled`,
 * `passesStatusFilter`, `StatusFilter`, `RowStatus`) now live in the
 * shared `../shell/registerStatus` module so the bank AND investment
 * registers derive status identically. They're re-exported here so
 * existing bank-side importers (the page + row components) don't churn.
 *
 * The genuinely bank-specific helpers (`taxDateSubLabel`,
 * `isInvestmentOwnedRow`) are defined in `../strategies/bankRowFacts` and
 * re-exported below.
 * This is a non-component module so the row components can import it
 * without tripping the react-refresh "only export components" rule.
 */
export { BANK_COLS } from '../strategies/bankStrategy';
export {
    isScheduled,
    passesStatusFilter,
    resolveRowStatus,
    type RowStatus,
    type StatusFilter,
} from '../shell/registerStatus';

/** Bank register grid: status / checkbox / date / check# / payee+memo
 *  / category+tags / amount / balance. Alias kept for symmetry with
 *  the investment register's `INVESTMENT_REGISTER_COLS`. */
export const BANK_REGISTER_COLS = BANK_COLS;

// `isInvestmentOwnedRow` and `taxDateSubLabel` are decided in the bank row facts (pure,
// so the row model and the phone surfaces read them without the cell renderers); they
// stay importable from here for the callers that always did.
export { isInvestmentOwnedRow, taxDateSubLabel } from '../strategies/bankRowFacts';
