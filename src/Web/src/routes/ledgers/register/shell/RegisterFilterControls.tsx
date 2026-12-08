import { useEffect, useId, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';

import { CheckList, type CheckListOption } from '@/components/ui/CheckList';
import { Checkbox } from '@/components/ui/Checkbox';
import { PillField } from '@/components/ui/PillField';
import {
    dismissOnEscape,
    happenedInside,
    useDismissOnPageEscape,
    useReturnFocusOnClose,
} from '@/components/ui/popoverDismissal';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { accountOptions, categoryOptions, securityOptions } from '@/routes/ledgers/reports/reportFilterOptions';
import { sameRegisterFilter, type RegisterFilterArgs } from '@/lib/api/register';
import { counterpartyWords, type CounterpartyKind } from '@/lib/counterparty';
import type { AccountSummary, SecuritySummary, TagDto } from '@/lib/types';

/**
 * Register search + structured-filter controls (mig 164 UI). A compact live
 * search box plus a "Filter ▾" popover for the structured dimensions (date /
 * amount range, category, tag, security). All server-side (the register is
 * windowed), so this only edits the {@link RegisterFilterArgs} and hands it up;
 * the controller pushes it into the fetch. The active-filter chips live in the
 * sibling {@link RegisterFilterChips} row so they can span the full width below
 * this control row.
 *
 * Counterparty (category or account), tag and security each take SEVERAL values
 * (ADR-0076 amendment): the report filters' shared checkbox list (CheckList) over
 * the options, a pill for each value picked, any of which matches. The selection
 * is exactly the ticked ids, an explicit list; an empty list is no filter.
 *
 * The `status`/`today` dimensions are owned elsewhere (the status dropdown +
 * the controller), so they're intentionally absent here.
 */
export interface RegisterFilterControlsProps {
    filter: RegisterFilterArgs;
    onChange: (next: RegisterFilterArgs) => void;
    /** EVERY account in the ledger. The picker applies its own eligibility and
     *  needs the rest for parent-path building. */
    accounts: readonly AccountSummary[];
    /**
     * What the OTHER side of a posting is on THIS register.
     *
     * The filter's `categoryIds` are really "counterparty account ids" — they
     * have always matched on the other leg, whatever type it is. On a money
     * account's register the other side is a category, so the list offers
     * categories. On a CATEGORY's register the other side is a money account,
     * and offering categories there filtered an axis the rows do not have: the
     * counterparty column shows "Checking", and nothing in the list matched it.
     */
    counterpartyKind?: CounterpartyKind;
    /** The amount range's currency: the account's on an account register, so its
     *  inputs show the symbol and round at its places; null on a category register,
     *  whose rows can be in different currencies: no symbol, no rounding (ADR-0114 D14). */
    currency: string | null;
    /** Ledger tags the Tag filter offers, by name (the register's filter holds names). */
    tags: readonly TagDto[];
    /** Securities for the Security list — omit to hide it (bank registers). */
    securities?: readonly SecuritySummary[];
    /** The search box, for a host that moves focus to it. */
    searchRef?: Ref<HTMLInputElement>;
}

export function RegisterFilterControls({
    filter,
    onChange,
    accounts,
    tags,
    securities,
    counterpartyKind = 'category',
    currency,
    searchRef,
}: RegisterFilterControlsProps) {
    const facingAccounts = counterpartyKind === 'account';
    const counterpartyLabel = counterpartyWords(counterpartyKind).noun;
    const popId = useId();
    const [open, setOpen] = useState(false);
    const rootRef = useRef<HTMLDivElement>(null);
    const toggleRef = useRef<HTMLButtonElement>(null);

    // Search is debounced locally so each keystroke doesn't re-seed the window;
    // the rest apply immediately (they change less often). Enter applies it at once.
    const [searchText, setSearchText] = useState(filter.search ?? '');
    // The box follows the filter when it changes from elsewhere (a chip, Clear all),
    // but not when the filter has only taken the box's own text trimmed: a pause
    // after a space would otherwise eat the space, and run the next word on.
    useEffect(() => {
        setSearchText((typed) => (typed.trim() === (filter.search ?? '') ? typed : filter.search ?? ''));
    }, [filter.search]);
    const applySearch = () => {
        const trimmed = searchText.trim();
        if (trimmed !== (filter.search ?? '')) onChange({ ...filter, search: trimmed || undefined });
    };
    useEffect(() => {
        const trimmed = searchText.trim();
        const current = filter.search ?? '';
        if (trimmed === current) return;
        const t = setTimeout(() => onChange({ ...filter, search: trimmed || undefined }), 300);
        return () => clearTimeout(t);
    }, [searchText, filter, onChange]);

    // Close the popover on a press outside it. A pick in the category picker is
    // a press inside, though it takes the option pressed off the page before
    // this hears it (ADR-0023 §L), so inside is where the press landed.
    useEffect(() => {
        if (!open) return;
        const onDoc = (e: MouseEvent) => {
            if (rootRef.current && !happenedInside(e, rootRef.current)) setOpen(false);
        };
        document.addEventListener('mousedown', onDoc);
        return () => document.removeEventListener('mousedown', onDoc);
    }, [open]);

    // Esc closes it too, from the popover or from the page, and focus goes
    // back to the Filter button however it closes (ADR-0023 §L). An open list
    // inside (a CheckList) closes on the first Esc and stops it, so the popover
    // closes on the next. With the popover closed, Esc in the search box beside
    // it is the box's, which clears it.
    useDismissOnPageEscape(open, () => setOpen(false));
    useReturnFocusOnClose(open, toggleRef);

    // An edit that leaves the filter as it was hands up nothing. The register
    // re-reads its rows and clears its selection on a new filter object, and
    // a field can report a value the filter already has.
    const set = (patch: Partial<RegisterFilterArgs>) => {
        const next = { ...filter, ...patch };
        if (!sameRegisterFilter(next, filter)) onChange(next);
    };

    // The rows of each list, built when what they read changes. A list's
    // selection is the explicit ids, and none is no filter (absent, never []).
    const list = (ids: readonly string[]): string[] | undefined => (ids.length > 0 ? [...ids] : undefined);
    const counterpartyIds = filter.categoryIds ?? NONE;
    const tagNames = filter.tags ?? NONE;
    const securityIds = filter.securityIds ?? NONE;
    const [showClosed, setShowClosed] = useState(true);
    // Every counterparty the ledger offers (names a pill, closed accounts too).
    const counterpartyAll = useMemo(
        () => (facingAccounts ? accountOptions(accounts, 'all', true, []) : categoryOptions(accounts)),
        [accounts, facingAccounts],
    );
    const counterpartyRows = useMemo(
        () => {
            if (facingAccounts) {
                return showClosed ? counterpartyAll : accountOptions(accounts, 'all', false, counterpartyIds);
            }
            return showClosed ? counterpartyAll : categoryOptions(accounts, false, counterpartyIds);
        },
        [accounts, facingAccounts, showClosed, counterpartyIds, counterpartyAll],
    );
    const tagRows = useMemo(() => tagNameOptions(tags), [tags]);
    const securityRows = useMemo(() => securityOptions(securities ?? []), [securities]);
    const counterpartyName = useMemo(() => {
        const byId = new Map(counterpartyAll.map((o) => [o.id, o.label]));
        return (id: string) => byId.get(id) ?? `Unknown ${counterpartyWords(counterpartyKind).lower}`;
    }, [counterpartyAll, counterpartyKind]);
    const securityName = useMemo(() => {
        const byId = new Map((securities ?? []).map((s) => [s.id, s.ticker ?? s.name]));
        return (id: string) => byId.get(id) ?? '(no longer exists)';
    }, [securities]);
    const num = (v: string): number | undefined => {
        const n = Number(v);
        return v.trim() === '' || Number.isNaN(n) ? undefined : n;
    };

    // The "Filter · N" badge counts the POPOVER dimensions only — search has its
    // own box (and its own chip), so it isn't part of this count.
    const popoverCount =
        (filter.dateFrom || filter.dateTo ? 1 : 0)
        + (filter.amountMin !== undefined || filter.amountMax !== undefined ? 1 : 0)
        + (counterpartyIds.length > 0 ? 1 : 0)
        + (tagNames.length > 0 ? 1 : 0)
        + (securityIds.length > 0 ? 1 : 0);
    const anyPopover = popoverCount > 0;

    const fieldClass = 'h-control-28px rounded border border-border bg-surface px-2 text-xs';

    return (
        <div ref={rootRef} className="flex min-w-0 items-center gap-2">
            <input
                ref={searchRef}
                type="search"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                onKeyDown={(e) => {
                    if (e.key !== 'Enter') return;
                    e.preventDefault();
                    applySearch();
                }}
                placeholder="Search…"
                aria-label="Search transactions"
                // Where focus goes while the row list is not on the page and
                // there is no "+ New transaction" (useRegisterFocusHome).
                data-register-home="search"
                title={`Search payee, memo, check #, ${counterpartyLabel.toLowerCase()}, or tag`}
                className={`${fieldClass} w-fixed-224px`}
            />
            <div
                className="relative shrink-0"
                onKeyDown={(e) => { if (open) dismissOnEscape(e, () => setOpen(false)); }}
            >
                <button
                    ref={toggleRef}
                    type="button"
                    onClick={() => setOpen((v) => !v)}
                    aria-expanded={open}
                    aria-controls={popId}
                    className={
                        'inline-flex h-control-28px items-center gap-1 rounded border px-2 text-xs '
                        + (anyPopover
                            ? 'border-accent bg-accent-soft text-accent'
                            : 'border-border bg-surface text-text hover:border-accent')
                    }
                >
                    Filter{anyPopover ? ` · ${popoverCount}` : ''}
                    <span aria-hidden>▾</span>
                </button>
                {open ? (
                    <div
                        id={popId}
                        className="absolute right-0 z-30 mt-1 w-fixed-320px rounded border border-border bg-surface p-3 text-xs shadow-lg"
                    >
                        <div className="flex gap-2">
                            <FilterField label="Date from">
                                <input type="date" value={filter.dateFrom ?? ''}
                                    onChange={(e) => set({ dateFrom: e.target.value || undefined })}
                                    className={`${fieldClass} w-full`} />
                            </FilterField>
                            <FilterField label="Date to">
                                <input type="date" value={filter.dateTo ?? ''}
                                    onChange={(e) => set({ dateTo: e.target.value || undefined })}
                                    className={`${fieldClass} w-full`} />
                            </FilterField>
                        </div>
                        <div className="flex gap-2">
                            <FilterField label="Amount min">
                                <MoneyInput currency={currency} value={filter.amountMin ?? ''}
                                    onValueChange={(text) => set({ amountMin: num(text) })}
                                    className={`${fieldClass} w-full`} />
                            </FilterField>
                            <FilterField label="Amount max">
                                <MoneyInput currency={currency} value={filter.amountMax ?? ''}
                                    onValueChange={(text) => set({ amountMax: num(text) })}
                                    className={`${fieldClass} w-full`} />
                            </FilterField>
                        </div>
                        <PillField
                            label={counterpartyLabel}
                            values={counterpartyIds.map((id) => ({ key: id, name: counterpartyName(id) }))}
                            onRemove={(id) => set({ categoryIds: list(counterpartyIds.filter((x) => x !== id)) })}
                            field={(fieldRef) => (
                                <CheckList
                                    label={capitalize(counterpartyWords(counterpartyKind).plural)}
                                    inputRef={fieldRef}
                                    options={counterpartyRows}
                                    selected={counterpartyIds}
                                    onChange={(ids) => set({ categoryIds: list(ids) })}
                                    extra={(
                                        <Checkbox
                                            label={facingAccounts ? 'Show closed accounts' : 'Show inactive categories'}
                                            wrapperClassName="text-xs"
                                            checked={showClosed}
                                            onChange={(e) => setShowClosed(e.target.checked)}
                                        />
                                    )}
                                />
                            )}
                        />
                        <PillField
                            label="Tags"
                            values={tagNames.map((name) => ({ key: name, name }))}
                            onRemove={(name) => set({ tags: list(tagNames.filter((x) => x !== name)) })}
                            field={(fieldRef) => (
                                <CheckList
                                    label="Tags"
                                    inputRef={fieldRef}
                                    // A row is a tag's NAME, which is what the register's filter holds.
                                    options={tagRows}
                                    selected={tagNames}
                                    onChange={(names) => set({ tags: list(names) })}
                                />
                            )}
                        />
                        {securities ? (
                            <PillField
                                label="Securities"
                                values={securityIds.map((id) => ({ key: id, name: securityName(id) }))}
                                onRemove={(id) => set({ securityIds: list(securityIds.filter((x) => x !== id)) })}
                                field={(fieldRef) => (
                                    <CheckList
                                        label="Securities"
                                        inputRef={fieldRef}
                                        options={securityRows}
                                        selected={securityIds}
                                        onChange={(ids) => set({ securityIds: list(ids) })}
                                    />
                                )}
                            />
                        ) : null}
                    </div>
                ) : null}
            </div>
        </div>
    );
}

/** No ids: a list dimension the filter leaves out. One array, so a memo reading it holds. */
const NONE: readonly string[] = [];

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The ledger's tags by name; a row's id is the name, which the API's `tag` matches. */
function tagNameOptions(tags: readonly TagDto[]): CheckListOption[] {
    return [...tags]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((t) => ({ id: t.name, label: t.name }));
}

function FilterField({ label, children }: { label: string; children: ReactNode }) {
    return (
        <label className="mb-2 flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">
                {label}
            </span>
            {children}
        </label>
    );
}
