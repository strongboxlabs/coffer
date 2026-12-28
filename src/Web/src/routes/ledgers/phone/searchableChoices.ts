import { CURRENCIES, MOST_USED_CURRENCIES } from '@/lib/currencies';

// The choices a `SearchableChoiceSheet` is given. A pure module (no React), so a page imports the
// currency groups without tripping the react-refresh "only export components" rule.

/** One row of a searchable choice sheet. The search matches the `label` only, never the `value`. */
export interface SearchableChoice {
    value: string;
    label: string;
}

/** A run of rows under an optional printed heading. A group with no heading is a plain list. */
export interface SearchableChoiceGroup {
    heading?: string;
    options: readonly SearchableChoice[];
}

let names: Intl.DisplayNames | null | undefined;

/** The English name the platform keeps for a currency code, or null where it keeps none. */
function currencyName(code: string): string | null {
    if (names === undefined) {
        try {
            names = new Intl.DisplayNames(['en'], { type: 'currency' });
        } catch {
            // An engine without Intl.DisplayNames: the rows read as their codes alone.
            names = null;
        }
    }
    if (names === null) return null;
    try {
        const name = names.of(code);
        return name !== undefined && name !== code ? name : null;
    } catch {
        return null;
    }
}

/** A currency's row: its code and, where the platform names it, the name ("EUR · Euro"). */
export function currencyChoice(code: string): SearchableChoice {
    const name = currencyName(code);
    return { value: code, label: name === null ? code : `${code} · ${name}` };
}

/**
 * The currency picker's two groups: "Most used" (the desktop's codes in the desktop's order),
 * then "All currencies" (every other accepted code, alphabetically). A code the list does not
 * hold (an account or ledger stored in a code that is now refused) leads "Most used", so the
 * picker can still show what is stored, as the desktop's `currencyChoices` does.
 */
export function currencyChoiceGroups(current: string): readonly SearchableChoiceGroup[] {
    const stored = CURRENCIES.includes(current) ? [] : [current];
    return [
        { heading: 'Most used', options: [...stored, ...MOST_USED_CURRENCIES].map(currencyChoice) },
        {
            heading: 'All currencies',
            options: CURRENCIES.filter((c) => !MOST_USED_CURRENCIES.includes(c)).map(currencyChoice),
        },
    ];
}
