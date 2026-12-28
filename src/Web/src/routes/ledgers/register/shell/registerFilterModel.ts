import type { CheckListOption } from '@/components/ui/CheckList';
import { sameRegisterFilter, type RegisterFilterArgs } from '@/lib/api/register';
import { counterpartyWords, type CounterpartyKind } from '@/lib/counterparty';
import { formatCurrency } from '@/lib/money';
import type { AccountSummary, SecuritySummary, TagDto } from '@/lib/types';

// What the register's Filter shows, decided apart from any markup: the badge count,
// the chip for each active dimension, the pickers' rows and the id -> name lookups.
// The desktop popover and chip row render from here, and so does any other surface
// that offers the same filter, so the words and the counts cannot drift. Pure module
// (no React).

/** The user-editable dimensions (status/today are owned elsewhere). One chip
 *  key per group: a date/amount range clears both bounds together. */
export type ChipDim = 'search' | 'dateFrom' | 'amountMin' | 'categoryIds' | 'tags' | 'securityIds';

export interface FilterChip {
    dim: ChipDim;
    label: string;
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * The count the "Filter · N" badge shows: the POPOVER dimensions only (date range,
 * amount range, counterparty, tags, securities, each counted once however many
 * values it holds). Search has its own box and its own chip, so it is not part of
 * this count.
 */
export function filterDimensionCount(filter: RegisterFilterArgs): number {
    return (filter.dateFrom || filter.dateTo ? 1 : 0)
        + (filter.amountMin !== undefined || filter.amountMax !== undefined ? 1 : 0)
        + ((filter.categoryIds?.length ?? 0) > 0 ? 1 : 0)
        + ((filter.tags?.length ?? 0) > 0 ? 1 : 0)
        + ((filter.securityIds?.length ?? 0) > 0 ? 1 : 0);
}

/**
 * The filter after an edit, or null when the edit leaves it as it was. The register
 * re-reads its rows and clears its selection on a new filter object, and a field can
 * report a value the filter already has, so an edit that changes nothing hands up nothing.
 */
export function patchedFilter(
    filter: RegisterFilterArgs,
    patch: Partial<RegisterFilterArgs>,
): RegisterFilterArgs | null {
    const next = { ...filter, ...patch };
    return sameRegisterFilter(next, filter) ? null : next;
}

/** A list dimension's value: the explicit ids, and none is no filter (absent, never []). */
export function idsOrNone(ids: readonly string[]): string[] | undefined {
    return ids.length > 0 ? [...ids] : undefined;
}

/** An amount bound as typed: a number, or undefined for an empty or unreadable field. */
export function amountBoundOf(text: string): number | undefined {
    const n = Number(text);
    return text.trim() === '' || Number.isNaN(n) ? undefined : n;
}

/** The line that says how many entries a filter matches: "1 match", "5 matches". */
export function matchCountLabel(count: number): string {
    return `${count} match${count === 1 ? '' : 'es'}`;
}

/** The ledger's tags by name; a row's id is the name, which the API's `tag` matches. */
export function tagNameOptions(tags: readonly TagDto[]): CheckListOption[] {
    return [...tags]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((t) => ({ id: t.name, label: t.name }));
}

/**
 * Names a counterparty id from the picker's options: the option's label, or
 * "Unknown category" / "Unknown account" for one the list no longer offers.
 */
export function counterpartyNamer(
    options: readonly Pick<CheckListOption, 'id' | 'label'>[],
    kind: CounterpartyKind,
): (id: string) => string {
    const byId = new Map(options.map((o) => [o.id, o.label]));
    return (id) => byId.get(id) ?? `Unknown ${counterpartyWords(kind).lower}`;
}

/**
 * Names a security id: its ticker, else its name (or what `nameOf` makes of it), or
 * "(no longer exists)".
 */
export function securityNamer(
    securities: readonly SecuritySummary[] | undefined,
    nameOf: (s: SecuritySummary) => string = (s) => s.ticker ?? s.name,
): (id: string) => string {
    const byId = new Map((securities ?? []).map((s) => [s.id, nameOf(s)]));
    return (id) => byId.get(id) ?? '(no longer exists)';
}

export interface FilterChipContext {
    /** EVERY account in the ledger, for a counterparty the path map lacks. */
    accounts: readonly AccountSummary[];
    /** Account id -> full slash path (`buildAccountPathMap(accounts)`). */
    categoryPaths: ReadonlyMap<string, string>;
    securities?: readonly SecuritySummary[];
    /** The amount range's currency: the account's on an account register, null on a
     *  category register (ADR-0114 D14). */
    currency: string | null;
    /** What the other side of a posting is here; labels the counterparty chip. */
    counterpartyKind?: CounterpartyKind;
}

/**
 * One chip per active dimension, in the order the row shows them: search, date range,
 * amount range, counterparty, tags, securities. A list dimension is ONE chip, as the
 * report's are: its values whole, in the order they were picked, the caption singular
 * for one and plural for several ("Tags: a, b"); the chip removes the dimension, a
 * value is taken off in the popover.
 */
export function registerFilterChips(
    filter: RegisterFilterArgs,
    { accounts, categoryPaths, securities, currency, counterpartyKind = 'category' }: FilterChipContext,
): FilterChip[] {
    // FULL PATH, not the leaf. This chip is the only thing on screen telling you
    // which of two same-named categories the register is filtered to, and a
    // ledger can hold the same leaf name under different parents, any number
    // of times.
    //
    // The fallback is a placeholder rather than the raw id: an
    // inactive or deleted category is absent from `categories`, and a UUID in a
    // chip is not an answer to "what am I filtered to". The chip is still
    // removable, which is what the user actually needs from it.
    const categoryName = (id: string) =>
        categoryPaths.get(id)
        ?? accounts.find((c) => c.id === id)?.name
        ?? `Unknown ${counterpartyWords(counterpartyKind).lower}`;
    const securityLabel = securityNamer(securities);

    const chips: FilterChip[] = [];
    const listChip = (dim: ChipDim, one: string, many: string, values: readonly string[]) => {
        if (values.length > 0) chips.push({ dim, label: `${values.length === 1 ? one : many}: ${values.join(', ')}` });
    };

    if (filter.search) chips.push({ dim: 'search', label: `"${filter.search}"` });
    if (filter.dateFrom || filter.dateTo)
        chips.push({ dim: 'dateFrom', label: `${filter.dateFrom ?? '…'} – ${filter.dateTo ?? '…'}` });
    // On an account register the bounds are in the account's currency and read as its
    // amounts do; on a category register, whose rows can be in different currencies,
    // they read as typed, with no symbol (ADR-0114 D14). The open end stays ∞.
    const bound = (n: number) => (currency === null ? String(n) : formatCurrency(n, currency));
    if (filter.amountMin !== undefined || filter.amountMax !== undefined)
        chips.push({
            dim: 'amountMin',
            label: `Amount: ${bound(filter.amountMin ?? 0)} – ${filter.amountMax === undefined ? '∞' : bound(filter.amountMax)}`,
        });
    const words = counterpartyWords(counterpartyKind);
    listChip('categoryIds', words.noun, capitalize(words.plural), (filter.categoryIds ?? []).map(categoryName));
    listChip('tags', 'Tag', 'Tags', filter.tags ?? []);
    listChip('securityIds', 'Security', 'Securities', (filter.securityIds ?? []).map(securityLabel));
    return chips;
}

/** The filter once a chip is removed: the dimension goes, a range's two bounds together. */
export function clearChipPatch(filter: RegisterFilterArgs, dim: ChipDim): RegisterFilterArgs {
    if (dim === 'dateFrom') return { ...filter, dateFrom: undefined, dateTo: undefined };
    if (dim === 'amountMin') return { ...filter, amountMin: undefined, amountMax: undefined };
    return { ...filter, [dim]: undefined };
}

/**
 * The filter after Clear all: every user dimension reset (status/today are added back
 * by the controller, so an empty object is the correct "no user filter" state). It
 * leaves the sub-category SCOPE alone, because the page only re-reads that key when it
 * is explicitly present: "clear the filters" should not silently change which register
 * you are looking at.
 */
export function clearedFilter(): RegisterFilterArgs {
    return {};
}
