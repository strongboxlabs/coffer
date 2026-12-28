import { useEffect, useId, useRef, type KeyboardEvent } from 'react';
import { Plus } from 'lucide-react';

import { FieldLabel } from '@/components/ui/FieldLabel';
import { useFieldSizeClass } from '@/components/ui/fieldSize';
import { pendingTextProps, usePendingButtonProps } from '@/components/ui/pending';
import { balanceFact } from '@/lib/registerRowFacts';
import type { RateUnavailable } from '@/lib/types';
import { cn } from '@/lib/cn';

import { DateField } from '../../../../components/DateField';
import { newLineSignPatch } from '../../../../bank-edit/signedAmount';
import type { TxnRowMode } from '../../../../TxnRowEdit';
import { Mixed } from '../../../../home/Money';
import { signedFigureText } from '../../../../bank-edit/bankSummary';
import { PhonePayeeField } from '../../../investment/phone/editor/PhonePayeeField';
import { pickedAccountText } from '../../../investment/phone/editor/pickedAccountText';
import { PickerRow } from '../../../investment/phone/editor/PickerRow';
import { SimilarChips } from '../../../investment/phone/editor/SimilarChips';
import { TaxDateField } from '../../../investment/phone/editor/TaxDateField';
import { NoRateButton } from '../../../investment/phone/NoRate';
import { BankAmountField, BankSumField } from './BankAmountField';
import { BankMergeCandidates } from './BankMergeCandidates';
import { BankMemoField, BankTagsRow, SectionCaption } from './BankNotesFields';
import { BankSecondAmount, SecondAmountPrefill } from './BankSecondAmount';
import { SplitLineCard } from './SplitLineCard';
import { COUNTERPARTY_PLACEHOLDER } from './splitLineText';
import { SplitIssueSummary } from './SplitIssueSummary';
import type { BankSheetModel } from './useBankSheetModel';

/**
 * The bank editor's form, for a frame to put in its body (EditorSheetFrame's `bodySections`): the
 * register's sheet, and the Review, Post and series hosts' own. Over a `useBankSheetModel`; the
 * sheets its rows open are `BankPickerSheets`, which the frame draws beside itself.
 *
 * Fields in the desktop's order, at the phone's 48 px (`PHONE_FIELD`, from the frame): Date, Tax
 * date, Check #, Payee with its Similar chips, the counterparty, Amount (a sign key at its left
 * edge, ADR-0134 D5), the second amount, Memo, Tags, "Split this transaction →", the merge
 * candidates. A split (two lines or more) keeps the header on top, takes the counterparty off it,
 * makes Amount the read-only sum, and draws its lines as cards that open a "Split line N" sheet
 * (ADR-0134 D1 (a)), with Add split, the line count, and the problems grouped.
 */
export function BankSheetFields({
    model, ledgerId, amountNote = null, taxDate = true, preEditBalance = false, onEnter,
}: {
    model: BankSheetModel;
    ledgerId: string;
    /** The rounded-at-import note, under Amount (Review passes it). */
    amountNote?: string | null;
    taxDate?: boolean;
    /** Show the pre-edit running balance under Amount (the register's edit, ADR-0134 C13). */
    preEditBalance?: boolean;
    /** Return in a field that presses Save. */
    onEnter: () => void;
}) {
    const { editor, pending } = model;
    const split = editor.postings.length > 1;
    const dateId = useId();
    const checkNumberId = useId();
    const sizeClass = useFieldSizeClass();
    const splitRef = useRef<HTMLButtonElement | null>(null);
    const pendingProps = usePendingButtonProps();

    // A collapse to one line leaves nothing under the pointer: focus goes to "Split this transaction →"
    // (the desktop does the same), the control that is left where the lines were.
    const seenCollapses = useRef(model.collapses);
    useEffect(() => {
        if (model.collapses !== seenCollapses.current) {
            seenCollapses.current = model.collapses;
            splitRef.current?.focus();
        }
    }, [model.collapses, split]);

    const returnPresses = (e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key !== 'Enter' || e.shiftKey || e.defaultPrevented) return;
        e.preventDefault();
        onEnter();
    };

    const first = editor.postings[0]!;
    const addLine = () => {
        editor.addPosting(newLineSignPatch(first));
        // The phone has no row to put the caret in: the new card is the thing to see.
        editor.setFocusKey(null);
    };

    const balance = preEditBalance
        ? <PreEditBalance mode={model.mode} onNoRate={(missing) => model.setPicking({ kind: 'noRate', missing })} />
        : null;

    return (
        <>
            <DateField
                id={dateId}
                label="Date"
                value={editor.postedAt}
                onChange={editor.setPostedAt}
                pending={pending}
                error={editor.dateIssue}
            />

            {taxDate ? (
                <TaxDateField value={editor.transactedAt} onChange={editor.setTransactedAt} pending={pending} />
            ) : null}

            <div className="flex min-w-0 flex-col gap-1 text-xs">
                <FieldLabel htmlFor={checkNumberId}>Check #</FieldLabel>
                <input
                    id={checkNumberId}
                    type="text"
                    enterKeyHint="done"
                    value={editor.checkNumber}
                    onChange={(e) => editor.setCheckNumber(e.target.value)}
                    onKeyDown={returnPresses}
                    placeholder="(optional)"
                    className={cn(
                        'h-control-28px w-full rounded border border-border bg-surface px-2 text-xs',
                        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                        'aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
                        sizeClass,
                    )}
                    {...pendingTextProps<HTMLInputElement>(pending)}
                />
            </div>

            <div className="flex min-w-0 flex-col gap-2">
                <PhonePayeeField
                    value={editor.payee}
                    onChange={editor.setPayee}
                    payees={model.payees}
                    pending={pending}
                    onEnter={onEnter}
                />
                {/* Recall chips, under the payee as on the desktop: an edit with one posting only. */}
                {split ? null : (
                    <SimilarChips
                        suggestions={editor.similarPayees}
                        accountPaths={model.accountPaths}
                        pending={pending}
                        showsCounterparty={() => true}
                        onApply={(s) => {
                            editor.setPayee(s.payee);
                            editor.patchPosting(first.key, { counterpartyId: s.counterpartyAccountId });
                        }}
                    />
                )}
            </div>

            {split ? (
                <>
                    <BankSumField
                        total={editor.sourceTotal.amount}
                        currency={editor.sourceTotal.currency}
                        balance={balance}
                    />
                    <BankMemoField
                        label="Memo (whole transaction)"
                        value={editor.txnMemo}
                        onChange={editor.setTxnMemo}
                        onReturn={onEnter}
                        placeholder="(optional)"
                        pending={pending}
                    />
                    <BankTagsRow
                        label="Tags (whole transaction)"
                        tags={editor.tags}
                        withinLimit={editor.tags.length <= editor.tagCeiling}
                        pending={pending}
                        onOpen={() => model.setPicking({ kind: 'tags', key: null })}
                    />
                    <BankMergeCandidates
                        candidates={editor.merge.candidates}
                        partsFor={editor.merge.partsFor}
                        selectedHeaderId={editor.merge.armedHeaderId}
                        pending={pending}
                        onSelect={editor.merge.toggle}
                    />
                    <section aria-labelledby={`${dateId}-splits`} className="flex min-w-0 flex-col gap-2">
                        <SectionCaption id={`${dateId}-splits`}>Splits</SectionCaption>
                        <ul className="flex flex-col gap-2">
                            {editor.postings.map((p, i) => (
                                <li key={p.key}>
                                    <SplitLineCard
                                        n={i + 1}
                                        posting={p}
                                        path={pickedAccountText(model.accounts, model.accountPaths, p.counterpartyId)}
                                        currency={editor.currencyOf(p)}
                                        sumCurrency={editor.sourceTotal.currency}
                                        issue={editor.issues.find((issue) => issue.key === p.key)}
                                        pending={pending}
                                        onOpen={() => model.openLine(p.key)}
                                        cardRef={(el) => model.registerCard(p.key, el)}
                                    />
                                </li>
                            ))}
                        </ul>
                        <button
                            type="button"
                            {...pendingProps(pending, addLine)}
                            title="Add another posting to this split"
                            className={cn(
                                'flex min-h-control-44px w-full items-center justify-center gap-2 rounded border border-dashed border-border',
                                'text-base font-medium text-accent',
                                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                                'aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
                            )}
                        >
                            <Plus className="size-icon-lg" aria-hidden />
                            Add split
                        </button>
                        <div className="flex items-baseline justify-between gap-3 px-0.5 text-[0.8125rem] text-text-subtle">
                            <span>{editor.postings.length} splits</span>
                            <span
                                className={cn(
                                    'font-mono text-base font-semibold tabular-nums',
                                    editor.sourceTotal.amount !== null && editor.sourceTotal.amount < 0
                                        ? 'text-state-danger' : 'text-text',
                                )}
                            >
                                {editor.sourceTotal.amount === null
                                    ? <Mixed />
                                    : signedFigureText(editor.sourceTotal.amount, editor.sourceTotal.currency)}
                            </span>
                        </div>
                        <SplitIssueSummary
                            issues={editor.issues}
                            counterparty={editor.counterparty}
                            pending={pending}
                            onOpenLine={model.openLine}
                        />
                    </section>
                    {editor.postings.map((p) => {
                        const side = editor.sideOf(p);
                        return side === null ? null : (
                            <SecondAmountPrefill
                                key={p.key}
                                ledgerId={ledgerId}
                                posting={p}
                                side={side}
                                currency={editor.currencyOf(p)}
                                date={editor.postedAt}
                                patchPosting={editor.patchPosting}
                            />
                        );
                    })}
                </>
            ) : (
                <>
                    <PickerRow
                        label={editor.counterparty.noun}
                        value={pickedAccountText(model.accounts, model.accountPaths, first.counterpartyId)}
                        placeholder={COUNTERPARTY_PLACEHOLDER}
                        pending={pending}
                        onOpen={() => model.setPicking({ kind: 'counterparty', key: first.key })}
                    />
                    <div className="flex min-w-0 flex-col gap-1">
                        <BankAmountField
                            posting={first}
                            currency={editor.currencyOf(first)}
                            onPatch={(patch) => editor.patchPosting(first.key, patch)}
                            note={amountNote}
                            pending={pending}
                        />
                        {/* The second amount takes the Balance's place, as on the desktop: the pre-edit
                            balance is not shown while one shows. */}
                        {editor.onlySide === null ? balance : null}
                    </div>
                    {editor.onlySide !== null ? (
                        <BankSecondAmount
                            ledgerId={ledgerId}
                            posting={first}
                            side={editor.onlySide}
                            currency={editor.currencyOf(first)}
                            date={editor.postedAt}
                            pending={pending}
                            onPatch={(fields) => editor.patchPosting(first.key, fields)}
                            invalid={editor.issues.some((i) => i.kind === 'second')}
                        />
                    ) : null}
                    <BankMemoField
                        label="Memo"
                        value={editor.txnMemo}
                        onChange={editor.setTxnMemo}
                        onReturn={onEnter}
                        placeholder={editor.memoInheriting ? editor.inherited!.memo! : '(optional)'}
                        inheritedFrom={editor.inheritedFrom}
                        inheriting={editor.memoInheriting}
                        pending={pending}
                    />
                    <BankTagsRow
                        label="Tags"
                        tags={editor.tags}
                        placeholderTags={editor.inherited?.tags}
                        inheritedFrom={editor.inheritedFrom}
                        inheriting={editor.tagsInheriting}
                        withinLimit={editor.tags.length <= editor.tagCeiling}
                        pending={pending}
                        onOpen={() => model.setPicking({ kind: 'tags', key: null })}
                    />
                    <button
                        ref={splitRef}
                        type="button"
                        {...pendingProps(pending, addLine)}
                        title={`Add a second posting to split this transaction across ${editor.counterparty.plural}`}
                        className={cn(
                            'flex min-h-control-44px w-full items-center rounded text-left text-[0.8125rem] text-accent',
                            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                            'aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
                        )}
                    >
                        Split this transaction →
                    </button>
                    <BankMergeCandidates
                        candidates={editor.merge.candidates}
                        partsFor={editor.merge.partsFor}
                        selectedHeaderId={editor.merge.armedHeaderId}
                        pending={pending}
                        onSelect={editor.merge.toggle}
                    />
                </>
            )}
        </>
    );
}

/**
 * The pre-edit running balance, as the desktop prints it in the edited row's Balance column under
 * the title "Pre-edit running balance": a phone has no hover, so the title is the label and the
 * figure follows. A balance that needs a rate the ledger lacks is the "no rate" button, whose sheet
 * names the pair and the day. Nothing for a new transaction, or a balance with no figure.
 */
function PreEditBalance({
    mode, onNoRate,
}: {
    mode: TxnRowMode;
    onNoRate: (missing: readonly RateUnavailable[]) => void;
}) {
    if (mode.kind !== 'edit') return null;
    const fact = balanceFact(mode);
    if (fact.kind === 'none') return null;
    return (
        <p className="flex items-center justify-between gap-3 text-[0.8125rem] leading-[1.3] text-text-muted">
            <span>Pre-edit running balance</span>
            <span className="font-mono tabular-nums">
                {fact.kind === 'text' ? fact.text : <NoRateButton missing={fact.missing} onOpen={onNoRate} />}
            </span>
        </p>
    );
}
