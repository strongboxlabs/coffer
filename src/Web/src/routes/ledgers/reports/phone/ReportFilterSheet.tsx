import { useState } from 'react';

import { FieldLabel } from '@/components/ui/FieldLabel';
import { PHONE_FIELD, PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { cn } from '@/lib/cn';
import type { AccountSummary } from '@/lib/types';
import type { ReportCleared, ReportSpec, ReportTaxTreatment } from '@/types/report';

import { TableFilterSheet } from '../../phone/TableFilterSheet';
import { NO_TABLE_FILTER, type TableFilterList, type TableFilterValue } from '../../phone/tableFilterModel';
import { leaveSheetsThen } from '../../phone/GoToLeave';
import { SwitchRow } from '../../phone/SwitchRow';
import type { ReportAccountScope } from '../reportFilterOptions';
import { NO_PAYEE_ID, UNTAGGED_ID } from '../reportFilterOptions';
import {
    NO_PAYEE_LABEL, TAX_TREATMENTS, TAX_TREATMENT_LABELS, UNTAGGED_LABEL, inTreatmentOrder,
} from '../reportFilters';
import {
    CLEARED_CHOICES, FILTER_TEXT_PLACEHOLDER, MAX_FILTER_TEXT_LENGTH, PR1_FIELDS, useReportFilterModel,
    type FilterListModel, type ReportFilterField,
} from '../useReportFilterModel';
import { changedPatch } from './reportSettingsModel';

const FIELD = cn('w-full rounded border border-border bg-surface text-text', PHONE_FIELD);

/** The sheet's names for the list it holds that is not the model's: the tax treatments. */
const TAX_TREATMENT_NOTE = 'Each sale counts under its account\'s tax treatment.';

/** A list's pill name for an id: the row it is, else the model's pill for it, else the id. */
function pillNamer(model: FilterListModel): (id: string) => string {
    const rows = new Map(model.rows.map((r) => [r.id, r.label]));
    return (id) => rows.get(id) ?? model.pills.find((p) => p.key === id)?.name ?? id;
}

const numText = (n: number | undefined): string => (n === undefined ? '' : String(n));

/**
 * The report's Filter as the phone's table filter sheet over a draft (`TableFilterSheet`): the
 * kind's lists (each its own page of tick rows), then Amount min and max, Text and Cleared, with
 * "N filters", Clear filters and Done under them. Every tick, field and Clear filters changes the
 * draft only. Done writes the whole filter once, through the same model the desktop's popover
 * reads (`useReportFilterModel`), so the rows, the payees' "(no payee)" and the tags' "Untagged"
 * choices, the last tax treatment off meaning no filter, and the way an amount, a text and a
 * cleared choice are kept in the spec are the desktop's and written once. Close, Back and
 * Escape apply nothing.
 *
 * The model's changes are collected rather than applied: each of its setters is called with the
 * draft's choice and hands its patch to a collector, and the patches together are what Done
 * writes, so one tap makes one `replace`.
 */
export function ReportFilterSheet({
    ledgerId, spec, accounts, fields = PR1_FIELDS, accountScope = 'all', amountCurrency, severalCurrencies, onApply, onClose,
}: {
    ledgerId: string;
    /** The spec in force: the draft starts as its filters. */
    spec: ReportSpec;
    accounts: readonly AccountSummary[] | undefined;
    fields?: readonly ReportFilterField[];
    accountScope?: ReportAccountScope;
    /** The currency the amount fields show: the ledger's, or null when it holds several. */
    amountCurrency: string | null;
    /** The ledger holds more than one currency: the amount fields say how they compare. */
    severalCurrencies: boolean;
    /** Done: what differs from `spec`, once. Empty when nothing changed. */
    onApply: (patch: Partial<ReportSpec>) => void;
    onClose: () => void;
}) {
    const [collector] = useState(() => ({ patch: {} as Partial<ReportSpec> }));
    const model = useReportFilterModel({
        ledgerId,
        spec,
        onChange: (patch) => { collector.patch = { ...collector.patch, ...patch }; },
        accounts,
        fields,
        accountScope,
    });
    const { shows } = model;

    const out: TableFilterList[] = [];
    if (shows('accounts')) {
        out.push({
            id: 'accounts', title: 'Accounts', rows: model.accounts.rows, pillName: pillNamer(model.accounts),
            extra: (
                <SwitchRow
                    label="Show closed accounts"
                    checked={model.accounts.showClosed}
                    onChange={(e) => model.accounts.setShowClosed(e.target.checked)}
                />
            ),
        });
    }
    if (shows('securities')) {
        out.push({ id: 'securities', title: 'Securities', rows: model.securities.rows, pillName: pillNamer(model.securities) });
    }
    if (shows('taxTreatments')) {
        out.push({
            id: 'taxTreatments', title: 'Tax treatment',
            rows: TAX_TREATMENTS.map((t) => ({ id: t, label: TAX_TREATMENT_LABELS[t] })),
            extra: <p className={cn('text-text-muted', PHONE_FIELD_TEXT.note)}>{TAX_TREATMENT_NOTE}</p>,
        });
    }
    if (shows('categories')) {
        out.push({
            id: 'categories', title: 'Categories', caption: 'Categories · includes subcategories',
            rows: model.categories.rows, pillName: pillNamer(model.categories),
            extra: (
                <SwitchRow
                    label="Show inactive categories"
                    checked={model.categories.showInactive}
                    onChange={(e) => model.categories.setShowInactive(e.target.checked)}
                />
            ),
        });
    }
    if (shows('payees')) {
        out.push({
            id: 'payees', title: 'Payees', rows: model.payees.rows,
            pillName: (id) => (id === NO_PAYEE_ID ? NO_PAYEE_LABEL : id.slice(2)),
        });
    }
    if (shows('tags')) {
        const named = pillNamer(model.tags);
        out.push({
            id: 'tags', title: 'Tags', rows: model.tags.rows,
            pillName: (id) => (id === UNTAGGED_ID ? UNTAGGED_LABEL : named(id)),
        });
    }

    const value: TableFilterValue = {
        ...NO_TABLE_FILTER,
        lists: {
            ...(shows('accounts') ? { accounts: model.accounts.selected } : {}),
            ...(shows('securities') ? { securities: model.securities.selected } : {}),
            ...(shows('taxTreatments') ? { taxTreatments: model.taxTreatments.selected } : {}),
            ...(shows('categories') ? { categories: model.categories.selected } : {}),
            ...(shows('payees') ? { payees: model.payees.selected } : {}),
            ...(shows('tags') ? { tags: model.tags.selected } : {}),
        },
        fields: {
            amountMin: numText(spec.minAmount),
            amountMax: numText(spec.maxAmount),
            text: spec.text ?? '',
            cleared: spec.cleared ?? '',
        },
    };

    const apply = (next: TableFilterValue) => {
        collector.patch = {};
        const ids = (id: string) => next.lists[id] ?? [];
        if (shows('accounts')) model.accounts.select(ids('accounts'));
        if (shows('securities')) model.securities.select(ids('securities'));
        if (shows('taxTreatments')) {
            const picked = inTreatmentOrder(ids('taxTreatments') as ReportTaxTreatment[]);
            collector.patch = { ...collector.patch, taxTreatments: picked.length > 0 ? picked : undefined };
        }
        if (shows('categories')) model.categories.select(ids('categories'));
        if (shows('payees')) model.payees.select(ids('payees'));
        if (shows('tags')) model.tags.select(ids('tags'));
        if (shows('amount')) {
            model.amount.setMin(next.fields.amountMin ?? '');
            model.amount.setMax(next.fields.amountMax ?? '');
        }
        if (shows('text')) {
            collector.patch = { ...collector.patch, ...model.textPatch(next.fields.text ?? '') };
        }
        if (shows('cleared')) {
            const cleared = next.fields.cleared ?? '';
            model.cleared.set(cleared === '' ? 'All' : (cleared as ReportCleared));
        }
        const patch = changedPatch(spec, collector.patch);
        leaveSheetsThen(() => onApply(patch));
    };

    const extraCount = (f: Readonly<Record<string, string>>) =>
        (shows('amount') && ((f.amountMin ?? '') !== '' || (f.amountMax ?? '') !== '') ? 1 : 0)
        + (shows('text') && (f.text ?? '').trim() !== '' ? 1 : 0)
        + (shows('cleared') && (f.cleared ?? '') !== '' ? 1 : 0);

    return (
        <TableFilterSheet
            value={value}
            lists={out}
            dates={false}
            onApply={apply}
            onClose={onClose}
            extraCount={extraCount}
            renderFields={(f, setField) => (
                <>
                    {shows('amount') ? (
                        <div className="flex flex-col gap-1">
                            <div className="grid grid-cols-2 gap-3">
                                <div className="flex min-w-0 flex-col gap-1">
                                    <FieldLabel htmlFor="filter-amount-min">Amount min</FieldLabel>
                                    <MoneyInput
                                        id="filter-amount-min"
                                        currency={amountCurrency}
                                        value={f.amountMin ?? ''}
                                        onValueChange={(t) => setField('amountMin', t)}
                                        className={FIELD}
                                    />
                                </div>
                                <div className="flex min-w-0 flex-col gap-1">
                                    <FieldLabel htmlFor="filter-amount-max">Amount max</FieldLabel>
                                    <MoneyInput
                                        id="filter-amount-max"
                                        currency={amountCurrency}
                                        value={f.amountMax ?? ''}
                                        onValueChange={(t) => setField('amountMax', t)}
                                        className={FIELD}
                                    />
                                </div>
                            </div>
                            {severalCurrencies ? (
                                <p className={cn('text-text-muted', PHONE_FIELD_TEXT.note)}>
                                    Compared in each transaction&apos;s own currency.
                                </p>
                            ) : null}
                        </div>
                    ) : null}
                    {shows('text') ? (
                        <div className="flex flex-col gap-1">
                            <FieldLabel htmlFor="filter-text">Text</FieldLabel>
                            <input
                                id="filter-text"
                                type="text"
                                value={f.text ?? ''}
                                onChange={(e) => setField('text', e.target.value)}
                                placeholder={FILTER_TEXT_PLACEHOLDER}
                                maxLength={MAX_FILTER_TEXT_LENGTH}
                                className={FIELD}
                            />
                        </div>
                    ) : null}
                    {shows('cleared') ? (
                        <div className="flex flex-col gap-1">
                            <span className={cn(
                                'font-semibold uppercase tracking-wider text-text-muted', PHONE_FIELD_TEXT.label,
                            )}
                            >
                                Cleared
                            </span>
                            <SegmentedControl
                                label="Cleared"
                                size="touch"
                                className="flex w-full"
                                options={CLEARED_CHOICES}
                                value={(f.cleared === undefined || f.cleared === '' ? 'All' : f.cleared) as 'All' | ReportCleared}
                                onChange={(v) => setField('cleared', v === 'All' ? '' : v)}
                            />
                        </div>
                    ) : null}
                </>
            )}
        />
    );
}
