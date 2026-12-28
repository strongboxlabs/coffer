import { useMemo, useState, type ReactNode } from 'react';

import { ActionFooter } from '@/components/ui/ActionFooter';
import { Checkbox } from '@/components/ui/Checkbox';
import { FIELD_LABEL_CLASS, FieldTextContext, PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { FilterPill } from '@/components/ui/PillField';
import { cn } from '@/lib/cn';
import { isRegisterFilterActive, type RegisterFilterArgs } from '@/lib/api/register';
import { counterpartyWords, type CounterpartyKind } from '@/lib/counterparty';
import type { AccountSummary, SecuritySummary, TagDto } from '@/lib/types';
import { accountOptions, categoryOptions, securityOptions } from '@/routes/ledgers/reports/reportFilterOptions';

import {
    amountBoundOf,
    clearedFilter,
    counterpartyNamer,
    filterDimensionCount,
    idsOrNone,
    matchCountLabel,
    patchedFilter,
    securityNamer,
    tagNameOptions,
} from '../../shell/registerFilterModel';
import { filterListPageParts, useFilterListSearch } from '../../../phone/FilterListPage';
import { PickerChevron } from './editor/PickerRow';
import { PhoneSheet } from './PhoneSheet';

const NONE: readonly string[] = [];

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A native field at the touch height, as every phone form field is. */
const FIELD_CLASS =
    'h-control-44px w-full rounded border border-border bg-surface px-3 text-base text-text';

type PickerKind = 'counterparties' | 'tags' | 'securities';

/** A field's caption as the editors print it: the desktop's capitals at the phone's 13px. The
 *  fields here are native controls inside their own `<label>`, so it is a span, not a `FieldLabel`. */
function FieldLabel({ children }: { children: ReactNode }) {
    return <span className={cn(FIELD_LABEL_CLASS, PHONE_FIELD_TEXT.label)}>{children}</span>;
}

/** A list dimension: its label, its values as pills, and the row that opens its picker. */
function ListField({
    label,
    pickerLabel,
    values,
    onRemove,
    onOpen,
    extra,
}: {
    label: string;
    pickerLabel: string;
    values: readonly { key: string; name: string }[];
    onRemove: (key: string) => void;
    onOpen: () => void;
    extra?: ReactNode;
}) {
    return (
        <div className="flex flex-col gap-1">
            <FieldLabel>{label}</FieldLabel>
            {values.length > 0 ? (
                <ul aria-label={label} className="flex flex-wrap gap-2">
                    {values.map((v) => (
                        <FilterPill key={v.key} name={v.name} onRemove={() => onRemove(v.key)} touch />
                    ))}
                </ul>
            ) : null}
            <button
                type="button"
                onClick={onOpen}
                className="flex min-h-control-44px w-full items-center justify-between rounded border border-border bg-surface px-3 text-base text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
                <span>{pickerLabel}</span>
                <PickerChevron />
            </button>
            {extra}
        </div>
    );
}

/**
 * The Filter as a tall sheet, with the desktop popover's fields and words: Date from and
 * to, Amount min and max (in the account's currency), Category, Tags and Securities. A
 * list is any-of within its field; every field must match. The lists open as a second
 * page of the same sheet (a search box over a tick list), and the footer keeps the live
 * match count in view with Clear all and Done. Show inactive categories is a tick on the
 * first page, under the Category row it narrows.
 *
 * It serves every register. `counterpartyKind` says what the other side of a posting is
 * here, as the desktop popover's does: an account's register faces categories (the
 * default), a category's faces money accounts, and then the row, its page and its pills
 * read "Account(s)", the list offers the ledger's accounts, and the tick reads "Show closed
 * accounts". `securities` is omitted by a register with no security leg, which then has no
 * Securities row. `currency` is null on a category's register, whose rows can be in
 * different currencies: the amount fields then show no symbol and round at no places.
 *
 * It edits the register's own filter object as it is touched (nothing is held back to
 * apply), so Done only closes it. What each edit means is `registerFilterModel`'s.
 */
export function FilterSheet({
    filter,
    onChange,
    accounts,
    tags,
    securities,
    counterpartyKind = 'category',
    currency,
    resultCount,
    onClose,
}: {
    filter: RegisterFilterArgs;
    onChange: (next: RegisterFilterArgs) => void;
    accounts: readonly AccountSummary[];
    tags: readonly TagDto[];
    /** The securities the Securities list offers; omit to draw no Securities row (a bank register). */
    securities?: readonly SecuritySummary[];
    /** What the other side of a posting is on this register; names and fills the counterparty list. */
    counterpartyKind?: CounterpartyKind;
    currency: string | null;
    resultCount: number | null;
    onClose: () => void;
}) {
    const [picker, setPicker] = useState<PickerKind | null>(null);
    const [showInactive, setShowInactive] = useState(true);
    const search = useFilterListSearch();

    const set = (patch: Partial<RegisterFilterArgs>) => {
        const next = patchedFilter(filter, patch);
        if (next !== null) onChange(next);
    };

    // The filter's `categoryIds` are the other leg's account ids, whatever type that is.
    const counterpartyIds = filter.categoryIds ?? NONE;
    const tagNames = filter.tags ?? NONE;
    const securityIds = filter.securityIds ?? NONE;
    const facingAccounts = counterpartyKind === 'account';

    // Every counterparty the ledger offers (names a pill, closed and inactive ones too).
    const counterpartyAll = useMemo(
        () => (facingAccounts ? accountOptions(accounts, 'all', true, []) : categoryOptions(accounts)),
        [accounts, facingAccounts],
    );
    const counterpartyRows = useMemo(() => {
        if (showInactive) return counterpartyAll;
        return facingAccounts
            ? accountOptions(accounts, 'all', false, counterpartyIds)
            : categoryOptions(accounts, false, counterpartyIds);
    }, [accounts, facingAccounts, showInactive, counterpartyAll, counterpartyIds]);
    const tagRows = useMemo(() => tagNameOptions(tags), [tags]);
    const securityRows = useMemo(() => securityOptions(securities ?? []), [securities]);
    const counterpartyName = useMemo(
        () => counterpartyNamer(counterpartyAll, counterpartyKind),
        [counterpartyAll, counterpartyKind],
    );
    // A pill names its security as the register's own Filter does: its ticker, else its name.
    const securityName = useMemo(() => securityNamer(securities), [securities]);

    const words = counterpartyWords(counterpartyKind);
    const counterpartyLabel = words.noun;
    const counterpartiesLabel = capitalize(words.plural);

    const count = filterDimensionCount(filter);
    const matchLine = resultCount !== null ? matchCountLabel(resultCount) : null;

    const openPicker = (kind: PickerKind) => {
        search.reset();
        setPicker(kind);
    };

    // ---- The second page: one list as a search box over tick rows ----------------
    // The list page is `LP/FilterListPage` (the report and tag-page filters draw the same one);
    // it is spread onto this one sheet, so the move between pages keeps the Modal mounted.
    if (picker !== null) {
        const page = picker === 'counterparties'
            ? { title: counterpartiesLabel, rows: counterpartyRows, selected: counterpartyIds }
            : picker === 'tags'
                ? { title: 'Tags', rows: tagRows, selected: tagNames }
                : { title: 'Securities', rows: securityRows, selected: securityIds };
        const apply = (ids: string[]) => {
            if (picker === 'counterparties') set({ categoryIds: idsOrNone(ids) });
            else if (picker === 'tags') set({ tags: idsOrNone(ids) });
            else set({ securityIds: idsOrNone(ids) });
        };
        return (
            <PhoneSheet
                tall
                onClose={onClose}
                {...filterListPageParts({
                    title: page.title,
                    rows: page.rows,
                    selected: page.selected,
                    onChange: apply,
                    onBack: () => setPicker(null),
                    search,
                })}
            />
        );
    }

    // ---- The first page: every dimension ----------------------------------------
    return (
        <PhoneSheet
            tall
            title={count > 0 ? `Filter · ${count}` : 'Filter'}
            onClose={onClose}
            footer={(
                <ActionFooter
                    layout="stacked"
                    summary={matchLine}
                    cancel={{
                        label: 'Clear all',
                        // As the desktop's Clear all: every dimension and the search, available
                        // while anything applies.
                        onClick: () => onChange(clearedFilter()),
                        disabled: !isRegisterFilterActive(filter),
                    }}
                    confirm={{ label: 'Done', onClick: onClose }}
                />
            )}
        >
            <div className="flex flex-col gap-4 px-4 py-4">
                <div className="grid grid-cols-2 gap-3">
                    <label className="flex min-w-0 flex-col gap-1">
                        <FieldLabel>Date from</FieldLabel>
                        <input
                            type="date"
                            value={filter.dateFrom ?? ''}
                            onChange={(e) => set({ dateFrom: e.target.value || undefined })}
                            className={FIELD_CLASS}
                        />
                    </label>
                    <label className="flex min-w-0 flex-col gap-1">
                        <FieldLabel>Date to</FieldLabel>
                        <input
                            type="date"
                            value={filter.dateTo ?? ''}
                            onChange={(e) => set({ dateTo: e.target.value || undefined })}
                            className={FIELD_CLASS}
                        />
                    </label>
                </div>
                {/* The amount fields' currency symbol takes the figure's 16px, as the editor's do. */}
                <FieldTextContext.Provider value={PHONE_FIELD_TEXT}>
                    <div className="grid grid-cols-2 gap-3">
                        <label className="flex min-w-0 flex-col gap-1">
                            <FieldLabel>Amount min</FieldLabel>
                            <MoneyInput
                                currency={currency}
                                value={filter.amountMin ?? ''}
                                onValueChange={(text) => set({ amountMin: amountBoundOf(text) })}
                                className={FIELD_CLASS}
                            />
                        </label>
                        <label className="flex min-w-0 flex-col gap-1">
                            <FieldLabel>Amount max</FieldLabel>
                            <MoneyInput
                                currency={currency}
                                value={filter.amountMax ?? ''}
                                onValueChange={(text) => set({ amountMax: amountBoundOf(text) })}
                                className={FIELD_CLASS}
                            />
                        </label>
                    </div>
                </FieldTextContext.Provider>
                <ListField
                    label={counterpartyLabel}
                    pickerLabel={counterpartiesLabel}
                    values={counterpartyIds.map((id) => ({ key: id, name: counterpartyName(id) }))}
                    onRemove={(id) => set({ categoryIds: idsOrNone(counterpartyIds.filter((x) => x !== id)) })}
                    onOpen={() => openPicker('counterparties')}
                    extra={(
                        <Checkbox
                            // The desktop popover's words for the tick, per kind of counterparty.
                            label={facingAccounts ? 'Show closed accounts' : 'Show inactive categories'}
                            wrapperClassName="min-h-control-44px text-base"
                            checked={showInactive}
                            onChange={(e) => setShowInactive(e.target.checked)}
                        />
                    )}
                />
                <ListField
                    label="Tags"
                    pickerLabel="Tags"
                    values={tagNames.map((name) => ({ key: name, name }))}
                    onRemove={(name) => set({ tags: idsOrNone(tagNames.filter((x) => x !== name)) })}
                    onOpen={() => openPicker('tags')}
                />
                {securities !== undefined ? (
                    <ListField
                        label="Securities"
                        pickerLabel="Securities"
                        values={securityIds.map((id) => ({ key: id, name: securityName(id) }))}
                        onRemove={(id) => set({ securityIds: idsOrNone(securityIds.filter((x) => x !== id)) })}
                        onOpen={() => openPicker('securities')}
                    />
                ) : null}
            </div>
        </PhoneSheet>
    );
}
