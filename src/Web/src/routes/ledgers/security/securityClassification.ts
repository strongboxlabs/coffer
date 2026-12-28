import type { SecurityComponent } from '@/lib/types';

// The classification options Edit security offers (ADR-0067), apart from how they are drawn:
// the desktop dialog's selects and the phone's picker rows list the same values in the same
// order, with the same words. A stored value is the snake_case code; its words are the code with
// the underscores as spaces, except the tax character's, which carry a hyphen.

/** An option: the stored code and the words that name it. */
export interface ClassificationOption {
    readonly value: string;
    readonly label: string;
}

/** The code as words: underscores as spaces. */
export const optionLabel = (code: string): string => code.replace(/_/g, ' ');

const options = (codes: readonly string[]): readonly ClassificationOption[] =>
    codes.map((value) => ({ value, label: optionLabel(value) }));

/** Vehicle: what kind of holding the security is. */
export const VEHICLE_TYPES = options([
    'mutual_fund', 'etf', 'stock', 'money_market', 'cit', 'separate_account', 'plan_529', 'option', 'cd', 'bond', 'other',
]);

/** The regions a security, or one look-through sleeve, is assigned to. */
export const REGION_CODES = ['us', 'developed_ex_us', 'emerging', 'global', 'na'] as const;
export const REGIONS = options(REGION_CODES);

/** Equity style axes: shown only for an equity security. */
export const EQUITY_SIZES = options(['large', 'mid', 'small']);
export const EQUITY_STYLES = options(['value', 'blend', 'growth']);

/** Fixed-income axes: shown only for a fixed-income security. */
export const FI_DURATIONS = options(['short', 'intermediate', 'long']);
export const FI_CREDITS = options(['government', 'investment_grade', 'high_yield']);

/** Tax character. */
export const TAX_CHARACTERS: readonly ClassificationOption[] = [
    { value: 'taxable', label: 'taxable' },
    { value: 'tax_managed', label: 'tax-managed' },
    { value: 'tax_exempt', label: 'tax-exempt' },
];

/** The asset classes a look-through sleeve decomposes a multi-asset security into. */
export const SLEEVE_CLASS_CODES = ['equity', 'fixed_income', 'cash', 'real_assets', 'alternative'] as const;
export const SLEEVE_CLASSES = options(SLEEVE_CLASS_CODES);

/** A sleeve the editor adds: equity, any region, no weight yet. */
export const newSleeve = (): SecurityComponent => ({ assetClass: 'equity', region: null, weight: 0 });

/** The weights of the sleeves added up; a weight that is not a number counts for nothing. */
export function sleevesTotal(rows: readonly SecurityComponent[]): number {
    return rows.reduce((sum, r) => sum + (Number.isFinite(r.weight) ? r.weight : 0), 0);
}

/** Whether the sleeves total 100%, to the one place they print at: the warning is the state, and a
 *  whole total is default text, never green (ADR-0023 §H). */
export const sleevesTotalIsWhole = (total: number): boolean => Math.abs(total - 100) < 0.05;

/** The total as it prints: one place and a percent sign. */
export const sleevesTotalText = (total: number): string => `${total.toFixed(1)}%`;
