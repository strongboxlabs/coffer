import { useEffect, useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { AccountCategoryPicker } from '@/components/register/AccountCategoryPicker';
import { TagSelect } from '@/components/tags/TagSelect';
import { ActionFooter } from '@/components/ui/ActionFooter';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { fetchTags } from '@/lib/api';
import { todayInputValue } from '@/lib/dates';
import type { AccountSummary } from '@/lib/types/account';
import type { BulkEditField, BulkEditResponse, BulkEditValue } from '@/lib/types';

import { DateField } from '../../components/DateField';

// The register's bulk edit dialog (FU-027). One dialog for the five fields: it asks for the
// value, then applies it to the selection all or nothing. A select-all, whose rows are not
// all on screen, asks once more, stating the count. A refusal from the server (an explicit
// selection naming a row that cannot take the edit) renders here, naming the rows and why;
// a select-all that left rows out says how many and why, and waits for Done.

const TITLES: Record<BulkEditField, string> = {
    payee: 'Set payee',
    memo: 'Set memo',
    date: 'Set date',
    category: 'Set category',
    tags: 'Set tags',
};

/** What the server's reason codes read as, for the line under a select-all's result. */
const REASON_WORDS: Record<string, string> = {
    'investment-transaction': 'investment transactions',
    split: 'splits',
    transfer: 'transfers',
    'read-only-row': 'shown read-only on this register',
    'side-not-on-transaction': 'not on this register\'s account',
    'tags-too-many': 'would hold too many tags',
};

function reasonWords(reason: string): string {
    return REASON_WORDS[reason] ?? reason;
}

export interface BulkEditDialogProps {
    ledgerId: string;
    /** The field being edited, or null while the dialog is closed. */
    field: BulkEditField | null;
    /** Full account universe for the ledger (the category picker builds paths from it). */
    accounts: readonly AccountSummary[];
    /** Rows selected, stated in the title and the select-all confirm. */
    count: number;
    /** The selection is "every row of this view": its rows are not all on screen. */
    allMode: boolean;
    pending: boolean;
    /** The server's refusal, naming rows and reasons. */
    error: string | null;
    /** A landed select-all that left rows out. */
    result: BulkEditResponse | null;
    onApply: (value: BulkEditValue) => void;
    onCancel: () => void;
}

export function BulkEditDialog({
    ledgerId,
    field,
    accounts,
    count,
    allMode,
    pending,
    error,
    result,
    onApply,
    onCancel,
}: BulkEditDialogProps) {
    const titleId = useId();
    const [text, setText] = useState('');
    const [date, setDate] = useState('');
    const [tags, setTags] = useState<readonly string[]>([]);
    const [categoryId, setCategoryId] = useState<string | null>(null);
    const [confirming, setConfirming] = useState(false);
    // The count the title read when Apply was pressed: a landed edit clears the selection,
    // so `count` falls to 0 while the dialog stays open on a select-all's result.
    const [shownCount, setShownCount] = useState(count);

    // Each open starts empty.
    useEffect(() => {
        if (field === null) return;
        setText('');
        setDate(todayInputValue());
        setTags([]);
        setCategoryId(null);
        setConfirming(false);
    }, [field]);

    const tagsQuery = useQuery({
        queryKey: ['tags', ledgerId],
        queryFn: () => fetchTags(ledgerId),
        staleTime: 60_000,
        enabled: field === 'tags',
    });

    if (field === null) return null;

    const plural = (n: number) => `${n} transaction${n === 1 ? '' : 's'}`;
    const value = (): BulkEditValue | null => {
        switch (field) {
            case 'payee': return { field, payee: text };
            case 'memo': return { field, memo: text };
            case 'date': return date === '' ? null : { field, date };
            case 'tags': return { field, tags: [...tags] };
            case 'category': return categoryId === null ? null : { field, categoryId };
        }
    };
    const ready = value() !== null;
    const submit = () => {
        const v = value();
        if (v === null) return;
        setShownCount(count);
        onApply(v);
    };
    const blankClears = field === 'payee' || field === 'memo' || field === 'tags';

    return (
        <Modal open onClose={onCancel} titleId={titleId}>
            <div className="flex flex-col gap-4 p-6">
                <h2 id={titleId} className="text-base font-semibold text-text">
                    {TITLES[field]} on {plural(result !== null ? shownCount : count)}
                </h2>
                {result !== null ? (
                    <>
                        <p className="text-sm text-text" role="status">
                            {result.changed === 0
                                ? 'No transaction was changed.'
                                : `Changed ${plural(result.changed)}.`}
                            {result.unchanged > 0 ? ` ${plural(result.unchanged)} already held it.` : ''}
                        </p>
                        <p className="text-sm text-text" role="status">
                            Left out {result.excluded}, which cannot take this edit:{' '}
                            {result.excludedBy.map((e) => `${e.count} ${reasonWords(e.reason)}`).join(', ')}.
                        </p>
                        <ActionFooter confirm={{ label: 'Done', onClick: onCancel }} />
                    </>
                ) : confirming ? (
                    <>
                        <p className="text-sm text-text">
                            This changes all {count} transactions in this view, including the ones not
                            on screen. Rows that cannot take it are left out and counted.
                        </p>
                        {error ? (
                            <p className="text-sm text-danger" role="alert">{error}</p>
                        ) : null}
                        <ActionFooter
                            tertiary={{ label: 'Back', onClick: () => setConfirming(false), pending }}
                            confirm={{ label: `Change ${count}`, onClick: submit, pending }}
                        />
                    </>
                ) : (
                    <>
                        {field === 'payee' ? (
                            <label className="flex flex-col gap-1 text-sm text-text-muted">
                                Payee
                                <Input
                                    autoFocus
                                    value={text}
                                    onChange={(e) => setText(e.target.value)}
                                    pending={pending}
                                />
                            </label>
                        ) : null}
                        {field === 'memo' ? (
                            <label className="flex flex-col gap-1 text-sm text-text-muted">
                                Memo
                                <Input
                                    autoFocus
                                    value={text}
                                    onChange={(e) => setText(e.target.value)}
                                    pending={pending}
                                />
                            </label>
                        ) : null}
                        {field === 'date' ? (
                            <DateField label="Date" value={date} onChange={setDate} pending={pending} autoFocus />
                        ) : null}
                        {field === 'category' ? (
                            <AccountCategoryPicker
                                accounts={accounts}
                                isEligible={(a) => a.accountType === 'category' && a.isActive && !a.isSystem}
                                valueId={categoryId}
                                onChangeId={setCategoryId}
                                label="Category"
                                placeholder="Category…"
                                pending={pending}
                                ariaLabel="Category for the selection"
                            />
                        ) : null}
                        {field === 'tags' ? (
                            <TagSelect
                                tags={tags}
                                allTags={tagsQuery.data ?? []}
                                onChange={setTags}
                                pending={pending}
                                aria-label="Tags for the selection"
                            />
                        ) : null}
                        {blankClears ? (
                            <p className="text-xs text-text-subtle">
                                {field === 'tags'
                                    ? 'Replaces each transaction\'s tags. Leave it empty to clear them.'
                                    : 'Leave it blank to clear it.'}
                            </p>
                        ) : null}
                        {error ? (
                            <p className="text-sm text-danger" role="alert">{error}</p>
                        ) : null}
                        <ActionFooter
                            cancel={{ label: 'Cancel', onClick: onCancel, pending }}
                            confirm={{
                                label: allMode ? 'Continue' : 'Apply',
                                onClick: allMode ? () => setConfirming(true) : submit,
                                disabled: !ready,
                                pending,
                            }}
                        />
                    </>
                )}
            </div>
        </Modal>
    );
}
