import {
    useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
    type MutableRefObject, type ReactNode, type RefObject,
} from 'react';
import { useQuery } from '@tanstack/react-query';

import { fetchPayees, fetchSecurities, fetchTags } from '@/lib/api';
import { cn } from '@/lib/cn';
import { CheckList, LinkButton } from '@/components/ui/CheckList';
import { Checkbox } from '@/components/ui/Checkbox';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { PillField } from '@/components/ui/PillField';
import { SegmentedControl, type SegmentedOption } from '@/components/ui/SegmentedControl';
import {
    dismissOnEscape,
    happenedInside,
    useDismissOnPageEscape,
    useReturnFocusOnClose,
} from '@/components/ui/popoverDismissal';
import type { AccountSummary } from '@/lib/types';
import type { ReportCleared, ReportSpec } from '@/types/report';

import {
    NO_PAYEE_ID, UNTAGGED_ID, accountOptions, categoryOptions, payeeOptions, payeeRowId, securityOptions,
    tagOptions, type ReportAccountScope,
} from './reportFilterOptions';
import {
    NO_PAYEE_LABEL, TAX_TREATMENTS, TAX_TREATMENT_LABELS, UNTAGGED_LABEL, activeFilterCount, clearAllFilters,
    inTreatmentOrder, namers, type FilterDim,
} from './reportFilters';

export type { ReportAccountScope } from './reportFilterOptions';

/**
 * The report's Filter popover (ADR-0104): which postings a report counts, by
 * account, category, payee, tag, amount, text and cleared status. Each list filter
 * holds several values, any of which matches (a pill each), and across filters
 * every one must hold. A list filter is a search over checkboxes that stays open
 * while rows are ticked, with Select all and Clear for the rows the search shows
 * (CheckList); the selection is the exact list of ticked ids.
 *
 * Every change is the spec's at once, so the report under the popover answers
 * as the filter is built. Text waits for typing to pause, as the register's
 * search does, so a word is not run a letter at a time.
 *
 * A report of its own kind (ADR-0118) shows only the fields its endpoint reads
 * (`fields`, in the popover's order whatever order they are given in), among them
 * the investment reports' Securities and Tax treatment (ADR-0118 D1), and offers only the
 * accounts it can cover (`accountScope`). What a field reads (tags, payees,
 * securities) is read only when the field is shown.
 */

/** A field of the Filter popover: a filter (reportFilters' FilterDim) the report reads. */
export type ReportFilterField = FilterDim;

/** PR 1's popover: the aggregation's and the Transactions report's filters. */
const PR1_FIELDS: readonly ReportFilterField[] = ['accounts', 'categories', 'payees', 'tags', 'amount', 'text', 'cleared'];

/*
 * The accounts the Accounts field offers (ReportAccountScope, reportFilterOptions).
 * `all` is PR 1's and `real` says the same thing by its name: every real account,
 * closed ones too (ADR-0085), never a category or a Holdings sibling (the system's
 * own). `brokerages` is the investment reports' and Returns': the investment
 * accounts, each as its brokerage.
 */

const CLEARED_OPTIONS: readonly SegmentedOption<'All' | ReportCleared>[] = [
    { value: 'All', label: 'All' },
    { value: 'Cleared', label: 'Cleared' },
    { value: 'NotCleared', label: 'Not cleared' },
];

/** The popover's fields' look: the register filter's dense field. */
const FIELD = 'h-control-28px w-full rounded border border-border bg-surface px-2 text-xs';

/**
 * The most text the server reads (ReportsEndpoints.MaxSpecTextLength); it refuses a
 * longer one. Both count UTF-16 code units, and the text is trimmed before it is
 * sent, so what the field holds is never refused.
 */
const MAX_TEXT_LENGTH = 500;

export function ReportFilterControls({
    ledgerId,
    spec,
    onChange,
    accounts,
    amountCurrency,
    severalCurrencies,
    toggleRef,
    fields = PR1_FIELDS,
    accountScope = 'all',
}: {
    ledgerId: string;
    spec: ReportSpec;
    onChange: (patch: Partial<ReportSpec>) => void;
    /** Every account and category in the ledger, closed ones included (ADR-0085). */
    accounts: readonly AccountSummary[] | undefined;
    /** The currency the amount fields show: the ledger's, or null when it holds several. */
    amountCurrency: string | null;
    /** The ledger holds more than one currency: the amount fields say how they compare. */
    severalCurrencies: boolean;
    /** The Filter button: the chips beside it hand focus back to it. */
    toggleRef: RefObject<HTMLButtonElement>;
    /** The fields the report reads; absent is PR 1's set. */
    fields?: readonly ReportFilterField[];
    /** The accounts the Accounts field offers; absent is PR 1's (every real account). */
    accountScope?: ReportAccountScope;
}) {
    const popId = useId();
    const [open, setOpen] = useState(false);
    const rootRef = useRef<HTMLDivElement>(null);
    // Text typed since the last pause is applied as the popover closes, however it
    // closes, rather than lost with the panel that held it. Only a close applies it:
    // leaving the report is not a close, and must not navigate back to it.
    const applyText = useRef<(() => void) | null>(null);
    const close = useCallback(() => {
        applyText.current?.();
        setOpen(false);
    }, []);

    // Close on a press outside. A pick in a picker is a press inside, though it
    // takes the option off the page before this hears it (ADR-0023 §L).
    useEffect(() => {
        if (!open) return;
        const onDoc = (e: MouseEvent) => {
            if (rootRef.current && !happenedInside(e, rootRef.current)) close();
        };
        document.addEventListener('mousedown', onDoc);
        return () => document.removeEventListener('mousedown', onDoc);
    }, [open, close]);

    // Esc closes it, from inside or from the page; a list inside closes on the
    // first Esc and stops it, so the popover closes on the next. Focus goes back
    // to the Filter button however it closes (ADR-0023 §L).
    useDismissOnPageEscape(open, close);
    useReturnFocusOnClose(open, toggleRef);

    const count = activeFilterCount(spec);

    return (
        <div
            ref={rootRef}
            className="relative shrink-0"
            onKeyDown={(e) => { if (open) dismissOnEscape(e, close); }}
        >
            <button
                ref={toggleRef}
                type="button"
                onClick={() => (open ? close() : setOpen(true))}
                aria-expanded={open}
                aria-controls={popId}
                aria-label={count > 0 ? `Filter, ${count} on` : 'Filter'}
                className={
                    'inline-flex h-control-28px items-center gap-1 rounded border px-2 text-xs '
                    + 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent '
                    + (count > 0
                        ? 'border-accent bg-accent-soft text-accent'
                        : 'border-border bg-surface text-text hover:border-accent')
                }
            >
                Filter{count > 0 ? ` · ${count}` : ''}
                <span aria-hidden>▾</span>
            </button>
            {open ? (
                <FilterPanel
                    id={popId}
                    ledgerId={ledgerId}
                    spec={spec}
                    onChange={onChange}
                    accounts={accounts}
                    amountCurrency={amountCurrency}
                    severalCurrencies={severalCurrencies}
                    applyTextRef={applyText}
                    fields={fields}
                    accountScope={accountScope}
                />
            ) : null}
        </div>
    );
}

function FilterPanel({
    id, ledgerId, spec, onChange, accounts, amountCurrency, severalCurrencies, applyTextRef, fields, accountScope,
}: {
    id: string;
    ledgerId: string;
    spec: ReportSpec;
    onChange: (patch: Partial<ReportSpec>) => void;
    accounts: readonly AccountSummary[] | undefined;
    amountCurrency: string | null;
    severalCurrencies: boolean;
    /** Set here to what applies the typed text at once, for the popover's close and Enter. */
    applyTextRef: MutableRefObject<(() => void) | null>;
    fields: readonly ReportFilterField[];
    accountScope: ReportAccountScope;
}) {
    const shows = (field: ReportFilterField) => fields.includes(field);
    // Read when the popover opens, under the keys every tag, payee and security list
    // shares, and only for a field the popover shows.
    const tagsQuery = useQuery({ queryKey: ['tags', ledgerId], queryFn: () => fetchTags(ledgerId), enabled: shows('tags') });
    const payeesQuery = useQuery({ queryKey: ['payees', ledgerId], queryFn: () => fetchPayees(ledgerId), enabled: shows('payees') });
    const securitiesQuery = useQuery({
        queryKey: ['securities', ledgerId],
        queryFn: () => fetchSecurities(ledgerId),
        enabled: shows('securities'),
    });
    const tags = tagsQuery.data;
    const look = namers({ accounts, tags, securities: securitiesQuery.data });
    // A pill's name: "…" while the names are on their way, never "gone" before
    // anything has been read (as the chips say it, filterChips).
    const named = (name: ((id: string) => string | undefined) | undefined, id: string) =>
        name === undefined ? '…' : name(id) ?? '(no longer exists)';
    const panelRef = useRef<HTMLDivElement>(null);

    // Text is applied when typing pauses, on Enter, and as the popover closes. The
    // latest onChange is read when the pause ends, so a re-render while typing (the
    // report answering the last change) does not restart the wait.
    const [text, setText] = useState(spec.text ?? '');
    const onChangeRef = useRef(onChange);
    useLayoutEffect(() => {
        onChangeRef.current = onChange;
    });
    // The field follows the spec when it changes from elsewhere (a chip, Clear
    // filters), but not when the spec has only taken the field's own text trimmed:
    // a pause after a space would otherwise eat the space, and run the next word on.
    useEffect(() => {
        setText((typed) => (typed.trim() === (spec.text ?? '') ? typed : spec.text ?? ''));
    }, [spec.text]);
    useEffect(() => {
        const next = text.trim() === '' ? undefined : text.trim();
        if (next === spec.text) return;
        const t = setTimeout(() => onChangeRef.current({ text: next }), 300);
        return () => clearTimeout(t);
    }, [text, spec.text]);
    useLayoutEffect(() => {
        applyTextRef.current = () => {
            const next = text.trim() === '' ? undefined : text.trim();
            if (next !== spec.text) onChangeRef.current({ text: next });
        };
        return () => { applyTextRef.current = null; };
    }, [applyTextRef, text, spec.text]);

    const accountIds = spec.accountIds ?? [];
    const securityIds = spec.securityIds ?? [];
    const treatments = spec.taxTreatments ?? [];
    const categoryIds = spec.categoryIds ?? [];
    const payees = spec.payees ?? [];
    const tagIds = spec.tagIds ?? [];
    const list = <T,>(values: readonly T[]): T[] | undefined => (values.length > 0 ? [...values] : undefined);

    // The rows of each list, built when what they read changes, not on every
    // change of the spec: a ledger's payees run to thousands.
    const [showClosed, setShowClosed] = useState(true);
    const accountRows = useMemo(
        () => accountOptions(accounts ?? [], accountScope, showClosed, spec.accountIds ?? []),
        [accounts, accountScope, showClosed, spec.accountIds],
    );
    const [showInactive, setShowInactive] = useState(true);
    const categoryRows = useMemo(
        () => categoryOptions(accounts ?? [], showInactive, spec.categoryIds ?? []),
        [accounts, showInactive, spec.categoryIds],
    );
    const securityRows = useMemo(() => securityOptions(securitiesQuery.data ?? []), [securitiesQuery.data]);
    const payeeRows = useMemo(() => payeeOptions(payeesQuery.data ?? []), [payeesQuery.data]);
    const tagRows = useMemo(() => tagOptions(tags ?? []), [tags]);
    const payeeSelected = useMemo(
        () => [...(spec.payees ?? []).map(payeeRowId), ...(spec.noPayee ? [NO_PAYEE_ID] : [])],
        [spec.payees, spec.noPayee],
    );
    const tagSelected = useMemo(
        () => [...(spec.tagIds ?? []), ...(spec.untagged ? [UNTAGGED_ID] : [])],
        [spec.tagIds, spec.untagged],
    );
    const loading = (read: boolean) => (read ? 'No matches' : 'Loading…');
    const num = (v: string): number | undefined => {
        const n = Number(v);
        return v.trim() === '' || Number.isNaN(n) ? undefined : Math.abs(n);
    };

    const count = activeFilterCount(spec);

    return (
        <div
            ref={panelRef}
            id={id}
            role="group"
            aria-label="Filters"
            tabIndex={-1}
            className="absolute top-full left-0 z-30 mt-1 w-fixed-320px rounded border border-border bg-surface p-3 text-xs shadow-lg focus-visible:outline-none"
        >
            {shows('accounts') ? (
                <PillField
                    label="Accounts"
                    values={accountIds.map((v) => ({ key: v, name: named(look.account, v) }))}
                    onRemove={(v) => onChange({ accountIds: list(accountIds.filter((x) => x !== v)) })}
                    field={(fieldRef) => (
                        <CheckList
                            label="Accounts"
                            inputRef={fieldRef}
                            // A real account the money moved in, closed ones too
                            // (ADR-0085); a Holdings sibling is the system's own.
                            // The investment reports cover brokerages only.
                            options={accountRows}
                            selected={accountIds}
                            onChange={(ids) => onChange({ accountIds: list(ids) })}
                            emptyText={loading(accounts !== undefined)}
                            extra={(
                                <Checkbox
                                    label="Show closed accounts"
                                    wrapperClassName="text-xs"
                                    checked={showClosed}
                                    onChange={(e) => setShowClosed(e.target.checked)}
                                />
                            )}
                        />
                    )}
                />
            ) : null}
            {shows('securities') ? (
                <PillField
                    label="Securities"
                    values={securityIds.map((v) => ({ key: v, name: named(look.security, v) }))}
                    onRemove={(v) => onChange({ securityIds: list(securityIds.filter((x) => x !== v)) })}
                    field={(fieldRef) => (
                        <CheckList
                            label="Securities"
                            inputRef={fieldRef}
                            options={securityRows}
                            selected={securityIds}
                            onChange={(ids) => onChange({ securityIds: list(ids) })}
                            emptyText={loading(securitiesQuery.data !== undefined)}
                        />
                    )}
                />
            ) : null}
            {shows('taxTreatments') ? (
                <fieldset className="mb-2 flex min-w-0 flex-col gap-0.5">
                    <legend className="mb-0.5 text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">
                        Tax treatment
                    </legend>
                    <div className="flex items-center gap-3">
                        {/* Every treatment ticked is a list of all five, never no filter. */}
                        <LinkButton onClick={() => onChange({ taxTreatments: [...TAX_TREATMENTS] })}>Select all</LinkButton>
                        <LinkButton onClick={() => onChange({ taxTreatments: undefined })}>Clear</LinkButton>
                    </div>
                    <div className="flex flex-col gap-1 pt-0.5">
                        {TAX_TREATMENTS.map((t) => (
                            <Checkbox
                                key={t}
                                label={TAX_TREATMENT_LABELS[t]}
                                wrapperClassName="text-xs"
                                checked={treatments.includes(t)}
                                // Kept in the list's order; the last one off is no
                                // filter, never an empty list that matches nothing.
                                onChange={(e) => onChange({
                                    taxTreatments: list(inTreatmentOrder(e.target.checked
                                        ? [...treatments, t]
                                        : treatments.filter((x) => x !== t))),
                                })}
                            />
                        ))}
                    </div>
                    <p className="mt-0.5 text-[0.6875rem] leading-[1.4] text-text-muted">
                        Each sale counts under its account's tax treatment.
                    </p>
                </fieldset>
            ) : null}
            {shows('categories') ? (
                <PillField
                    label="Categories · includes subcategories"
                    values={categoryIds.map((v) => ({
                        key: v,
                        name: named(look.categoryPath && ((id) => look.categoryPath!(id)?.join('/')), v),
                    }))}
                    onRemove={(v) => onChange({ categoryIds: list(categoryIds.filter((x) => x !== v)) })}
                    field={(fieldRef) => (
                        <CheckList
                            label="Categories"
                            inputRef={fieldRef}
                            // Every category, the ledger's Uncategorized and
                            // inactive ones among them: a report reads history.
                            options={categoryRows}
                            selected={categoryIds}
                            onChange={(ids) => onChange({ categoryIds: list(ids) })}
                            emptyText={loading(accounts !== undefined)}
                            extra={(
                                <Checkbox
                                    label="Show inactive categories"
                                    wrapperClassName="text-xs"
                                    checked={showInactive}
                                    onChange={(e) => setShowInactive(e.target.checked)}
                                />
                            )}
                        />
                    )}
                />
            ) : null}
            {shows('payees') ? (
                <PillField
                    label="Payees"
                    values={[
                        ...payees.map((p) => ({ key: `p:${p}`, name: p })),
                        ...(spec.noPayee ? [{ key: 'none', name: NO_PAYEE_LABEL }] : []),
                    ]}
                    onRemove={(key) => onChange(key === 'none'
                        ? { noPayee: undefined }
                        : { payees: list(payees.filter((p) => `p:${p}` !== key)) })}
                    field={(fieldRef) => (
                        <CheckList
                            label="Payees"
                            inputRef={fieldRef}
                            options={payeeRows}
                            selected={payeeSelected}
                            onChange={(ids) => onChange({
                                payees: list(ids.filter((id) => id !== NO_PAYEE_ID).map((id) => id.slice(2))),
                                noPayee: ids.includes(NO_PAYEE_ID) ? true : undefined,
                            })}
                            emptyText={loading(payeesQuery.data !== undefined)}
                        />
                    )}
                />
            ) : null}
            {shows('tags') ? (
                <PillField
                    label="Tags"
                    values={[
                        ...tagIds.map((v) => ({ key: v, name: named(look.tag, v) })),
                        ...(spec.untagged ? [{ key: '__untagged__', name: UNTAGGED_LABEL }] : []),
                    ]}
                    onRemove={(key) => onChange(key === '__untagged__'
                        ? { untagged: undefined }
                        : { tagIds: list(tagIds.filter((x) => x !== key)) })}
                    field={(fieldRef) => (
                        <CheckList
                            label="Tags"
                            inputRef={fieldRef}
                            // A row is a tag's id, which is what the spec keeps.
                            options={tagRows}
                            selected={tagSelected}
                            onChange={(ids) => onChange({
                                tagIds: list(ids.filter((id) => id !== UNTAGGED_ID)),
                                untagged: ids.includes(UNTAGGED_ID) ? true : undefined,
                            })}
                            emptyText={loading(tags !== undefined)}
                        />
                    )}
                />
            ) : null}
            {shows('amount') ? (
                <>
                    <div className={severalCurrencies ? 'flex items-start gap-2' : 'mb-2 flex items-start gap-2'}>
                        <Field label="Amount min">
                            <MoneyInput
                                currency={amountCurrency}
                                value={spec.minAmount ?? ''}
                                onValueChange={(t) => onChange({ minAmount: num(t) })}
                                aria-label="Amount min"
                                className={FIELD}
                            />
                        </Field>
                        <Field label="Amount max">
                            <MoneyInput
                                currency={amountCurrency}
                                value={spec.maxAmount ?? ''}
                                onValueChange={(t) => onChange({ maxAmount: num(t) })}
                                aria-label="Amount max"
                                className={FIELD}
                            />
                        </Field>
                    </div>
                    {severalCurrencies ? (
                        <p className="mt-0.5 mb-2 text-[0.6875rem] leading-[1.4] text-text-muted">
                            Compared in each transaction's own currency.
                        </p>
                    ) : null}
                </>
            ) : null}
            {shows('text') ? (
                <Field label="Text" className="mb-2">
                    <input
                        type="text"
                        value={text}
                        onChange={(e) => setText(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key !== 'Enter') return;
                            e.preventDefault();
                            applyTextRef.current?.();
                        }}
                        placeholder="Payee, memo, check #, category or tag"
                        aria-label="Text"
                        maxLength={MAX_TEXT_LENGTH}
                        className={FIELD}
                    />
                </Field>
            ) : null}
            {shows('cleared') ? (
                <div className="mb-2 flex flex-col items-start gap-0.5">
                    <span className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">
                        Cleared
                    </span>
                    <SegmentedControl
                        label="Cleared"
                        options={CLEARED_OPTIONS}
                        value={spec.cleared ?? 'All'}
                        onChange={(v) => onChange({ cleared: v === 'All' ? undefined : v })}
                    />
                </div>
            ) : null}
            <div className="-mx-3 -mb-3 mt-1 flex items-center justify-between border-t border-border px-3 py-2">
                <span className="text-text-muted">
                    {count === 0 ? 'No filters' : `${count} filter${count === 1 ? '' : 's'}`}
                </span>
                {count > 0 ? (
                    <button
                        type="button"
                        onClick={() => {
                            onChange(clearAllFilters());
                            setText('');
                            // The link goes with the filters; focus stays in the
                            // popover rather than falling to the page (ADR-0023 §L).
                            panelRef.current?.focus();
                        }}
                        className="rounded text-xs text-accent underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                        Clear filters
                    </button>
                ) : null}
            </div>
        </div>
    );
}

/** A caption over a control. */
function Field({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
    return (
        <div className={cn('flex min-w-0 flex-1 flex-col gap-0.5', className)}>
            <span className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">
                {label}
            </span>
            {children}
        </div>
    );
}
