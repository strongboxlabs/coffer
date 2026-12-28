import { useId, useMemo, useState, type ReactNode } from 'react';

import { ActionFooter } from '@/components/ui/ActionFooter';
import {
    CHECKLIST_EMPTY_TEXT,
    checkListSearchPlaceholder,
    matchOptions,
} from '@/components/ui/checkListModel';
import { FIELD_LABEL_CLASS, FieldTextContext, PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { FilterPill } from '@/components/ui/PillField';
import { cn } from '@/lib/cn';

import { PickerChevron } from '../register/investment/phone/editor/PickerRow';
import { SHEET_ROW } from '../register/investment/phone/editor/SheetSearch';
import { PhoneSheet } from '../register/investment/phone/PhoneSheet';
import { PickedMark } from '../register/shell/registerCues';
import {
    FILTER_SEARCH_CLASS,
    filterListPageParts,
    filterPageHeader,
    useFilterListSearch,
} from './FilterListPage';
import {
    NO_TABLE_FILTER,
    tableFilterCount,
    type TableFilterList,
    type TableFilterSingle,
    type TableFilterValue,
} from './tableFilterModel';

// The phone's filter for a table that is not a register: a security's Transactions, a tag's
// page, a report. It is `FilterSheet`'s sibling and shares its drawing (the tall sheet, the
// pill rows, the list page); what differs is WHEN it applies. The register's Filter edits the
// register as it is touched. This one holds a DRAFT: every tick, date and field changes the
// draft only, and Done hands it over once (`onApply`). Closing it any other way (its Close,
// the browser's Back, Escape, the backdrop) hands nothing over, so a half-made filter never
// reaches the list under it.
//
// What a filter holds is a `TableFilterValue` (`tableFilterModel`), the same shape in and out, so a
// caller keeps its own filter model and maps it to and from this one. Text is '' and a list is []
// when a dimension is not filtering.

const NONE: readonly string[] = [];

const FIELD_CLASS = 'h-control-44px w-full rounded border border-border bg-surface px-3 text-base text-text';

const PICKER_ROW_CLASS =
    'flex min-h-control-44px w-full items-center justify-between gap-2 rounded border border-border bg-surface px-3 text-left text-base text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';

/** A field's caption as the editors print it: the desktop's capitals at the phone's 13px. */
function Caption({ id, children }: { id?: string; children: ReactNode }) {
    return <span id={id} className={cn(FIELD_LABEL_CLASS, PHONE_FIELD_TEXT.label)}>{children}</span>;
}

/** A checkbox list on the first page: its caption, its ticked rows as pills, the row that opens its page. */
function ListRow({
    list,
    ids,
    onRemove,
    onOpen,
}: {
    list: TableFilterList;
    ids: readonly string[];
    onRemove: (id: string) => void;
    onOpen: () => void;
}) {
    const names = useMemo(() => new Map(list.rows.map((r) => [r.id, r.label])), [list.rows]);
    const nameOf = list.pillName ?? ((id: string) => names.get(id) ?? id);
    const caption = list.caption ?? list.title;
    return (
        <div className="flex flex-col gap-1">
            <Caption>{caption}</Caption>
            {ids.length > 0 ? (
                <ul aria-label={caption} className="flex flex-wrap gap-2">
                    {ids.map((id) => (
                        <FilterPill key={id} name={nameOf(id)} onRemove={() => onRemove(id)} touch />
                    ))}
                </ul>
            ) : null}
            <button type="button" onClick={onOpen} className={PICKER_ROW_CLASS}>
                <span>{list.title}</span>
                <PickerChevron />
            </button>
            {list.extra}
        </div>
    );
}

/** A single-choice list on the first page: its caption over the row that shows the choice and opens its page. */
function SingleRow({
    single,
    chosen,
    onOpen,
}: {
    single: TableFilterSingle;
    chosen: string;
    onOpen: () => void;
}) {
    const captionId = useId();
    const valueId = useId();
    const label = chosen === ''
        ? single.allLabel
        : single.rows.find((r) => r.id === chosen)?.label ?? single.allLabel;
    return (
        <div className="flex flex-col gap-1">
            <Caption id={captionId}>{single.caption ?? single.title}</Caption>
            <button
                type="button"
                onClick={onOpen}
                aria-labelledby={`${captionId} ${valueId}`}
                className={PICKER_ROW_CLASS}
            >
                <span id={valueId} className="min-w-0 truncate">{label}</span>
                <PickerChevron />
            </button>
        </div>
    );
}

type Page = { kind: 'list' | 'single'; id: string } | null;

/**
 * The table filter as a tall sheet over a staged draft (see the file's header). The first page
 * holds, in the caller's order, the date range (`dates`: first, last or none), the single-choice
 * lists, the checkbox lists and the caller's own fields (`renderFields`); each list opens a page
 * of its own and comes back to the first. The footer says how many dimensions the draft filters
 * ("2 filters", nothing for none), with Clear filters (which empties the DRAFT) and Done.
 *
 * The sheet is one `PhoneSheet` for every page, so moving between pages keeps the Modal mounted.
 */
export function TableFilterSheet({
    value,
    onApply,
    onClose,
    lists = [],
    singles = [],
    dates = 'first',
    dateLabels = { from: 'Date from', to: 'Date to' },
    renderFields,
    extraCount,
}: {
    /** The filter in force: the draft starts as this. */
    value: TableFilterValue;
    /** Done: the draft, once. */
    onApply: (next: TableFilterValue) => void;
    /** Every other way out: nothing applies. */
    onClose: () => void;
    lists?: readonly TableFilterList[];
    singles?: readonly TableFilterSingle[];
    /** Where the date range sits on the first page, or false for none. */
    dates?: 'first' | 'last' | false;
    /** The date fields' words. */
    dateLabels?: { from: string; to: string };
    /** The caller's own fields (amounts, text, a choice), drawn after the lists with the phone's field text. */
    renderFields?: (
        fields: Readonly<Record<string, string>>,
        setField: (name: string, text: string) => void,
    ) => ReactNode;
    /** How many dimensions the caller's fields filter; each field that has text by default. */
    extraCount?: (fields: Readonly<Record<string, string>>) => number;
}) {
    const [draft, setDraft] = useState<TableFilterValue>(value);
    const [page, setPage] = useState<Page>(null);
    const search = useFilterListSearch();

    const patch = (next: Partial<TableFilterValue>) => setDraft((d) => ({ ...d, ...next }));
    const setList = (id: string, ids: readonly string[]) =>
        setDraft((d) => ({ ...d, lists: { ...d.lists, [id]: ids } }));
    const setSingle = (id: string, chosen: string) =>
        setDraft((d) => ({ ...d, singles: { ...d.singles, [id]: chosen } }));
    const setField = (name: string, text: string) =>
        setDraft((d) => ({ ...d, fields: { ...d.fields, [name]: text } }));

    const count = tableFilterCount(draft, extraCount);
    const summary = count === 0 ? null : `${count} ${count === 1 ? 'filter' : 'filters'}`;
    const back = () => setPage(null);

    // ---- A list's page ------------------------------------------------------------
    const list = page?.kind === 'list' ? lists.find((l) => l.id === page.id) : undefined;
    if (list !== undefined) {
        return (
            <PhoneSheet
                tall
                onClose={onClose}
                {...filterListPageParts({
                    title: list.title,
                    rows: list.rows,
                    selected: draft.lists[list.id] ?? NONE,
                    onChange: (ids) => setList(list.id, ids),
                    onBack: back,
                    search,
                })}
            />
        );
    }

    // ---- A single choice's page: "all" and one row each, a tap picks and returns ----
    const single = page?.kind === 'single' ? singles.find((s) => s.id === page.id) : undefined;
    if (single !== undefined) {
        const chosen = draft.singles[single.id] ?? '';
        const shown = matchOptions(single.rows, search.query);
        const pick = (id: string) => {
            setSingle(single.id, id);
            back();
        };
        return (
            <PhoneSheet
                tall
                ariaLabel={single.title}
                onClose={onClose}
                header={filterPageHeader(single.title, back)}
                footer={<ActionFooter layout="stacked" confirm={{ label: 'Done', onClick: back }} />}
            >
                <div className="flex flex-col">
                    <div className="px-4 py-2">
                        <label htmlFor={search.searchId} className="sr-only">Search {single.title.toLowerCase()}</label>
                        <input
                            id={search.searchId}
                            type="search"
                            value={search.query}
                            onChange={(e) => search.setQuery(e.target.value)}
                            placeholder={checkListSearchPlaceholder(single.title)}
                            className={FILTER_SEARCH_CLASS}
                        />
                    </div>
                    <div role="radiogroup" aria-label={single.title}>
                        <ChoiceRow label={single.allLabel} picked={chosen === ''} onPick={() => pick('')} />
                        {shown.map((r) => (
                            <ChoiceRow
                                key={r.id}
                                label={r.label}
                                detail={r.detail}
                                picked={chosen === r.id}
                                onPick={() => pick(r.id)}
                            />
                        ))}
                    </div>
                    {shown.length === 0 ? (
                        <p className="px-4 py-4 text-sm text-text-muted">{CHECKLIST_EMPTY_TEXT}</p>
                    ) : null}
                </div>
            </PhoneSheet>
        );
    }

    // ---- The first page: every dimension ------------------------------------------
    const dateRange = (
        <div className="grid grid-cols-2 gap-3">
            <label className="flex min-w-0 flex-col gap-1">
                <Caption>{dateLabels.from}</Caption>
                <input
                    type="date"
                    value={draft.dateFrom}
                    max={draft.dateTo || undefined}
                    onChange={(e) => patch({ dateFrom: e.target.value })}
                    className={FIELD_CLASS}
                />
            </label>
            <label className="flex min-w-0 flex-col gap-1">
                <Caption>{dateLabels.to}</Caption>
                <input
                    type="date"
                    value={draft.dateTo}
                    min={draft.dateFrom || undefined}
                    onChange={(e) => patch({ dateTo: e.target.value })}
                    className={FIELD_CLASS}
                />
            </label>
        </div>
    );
    return (
        <PhoneSheet
            tall
            title={count > 0 ? `Filter · ${count}` : 'Filter'}
            onClose={onClose}
            footer={(
                <ActionFooter
                    layout="stacked"
                    summary={summary}
                    cancel={{
                        label: 'Clear filters',
                        // Empties the draft, not the filter in force: nothing applies until Done.
                        onClick: () => setDraft(NO_TABLE_FILTER),
                        disabled: count === 0,
                    }}
                    confirm={{ label: 'Done', onClick: () => onApply(draft) }}
                />
            )}
        >
            <div className="flex flex-col gap-4 px-4 py-4">
                {dates === 'first' ? dateRange : null}
                {singles.map((s) => (
                    <SingleRow
                        key={s.id}
                        single={s}
                        chosen={draft.singles[s.id] ?? ''}
                        onOpen={() => { search.reset(); setPage({ kind: 'single', id: s.id }); }}
                    />
                ))}
                {lists.map((l) => (
                    <ListRow
                        key={l.id}
                        list={l}
                        ids={draft.lists[l.id] ?? NONE}
                        onRemove={(id) => setList(l.id, (draft.lists[l.id] ?? NONE).filter((x) => x !== id))}
                        onOpen={() => { search.reset(); setPage({ kind: 'list', id: l.id }); }}
                    />
                ))}
                {renderFields !== undefined ? (
                    <FieldTextContext.Provider value={PHONE_FIELD_TEXT}>
                        {renderFields(draft.fields, setField)}
                    </FieldTextContext.Provider>
                ) : null}
                {dates === 'last' ? dateRange : null}
            </div>
        </PhoneSheet>
    );
}

/** One row of a single-choice page: 52px, the picked one marked. */
function ChoiceRow({
    label,
    detail,
    picked,
    onPick,
}: {
    label: string;
    detail?: string;
    picked: boolean;
    onPick: () => void;
}) {
    return (
        <button
            type="button"
            role="radio"
            aria-checked={picked}
            onClick={onPick}
            className={cn(SHEET_ROW, 'border-b border-border/50', picked ? 'bg-accent-soft text-accent' : 'active:bg-surface-hover')}
        >
            <span className="flex min-w-0 items-baseline gap-2">
                <span className="min-w-0 truncate">{label}</span>
                {detail !== undefined ? <span className="flex-none text-sm text-text-muted">{detail}</span> : null}
            </span>
            {picked ? <PickedMark /> : null}
        </button>
    );
}
