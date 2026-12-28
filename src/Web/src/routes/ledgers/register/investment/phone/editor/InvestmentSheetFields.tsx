import { Fragment, useEffect, useId, useRef, type ReactNode } from 'react';

import { FieldLabel } from '@/components/ui/FieldLabel';
import { useFieldSizeClass } from '@/components/ui/fieldSize';
import { pendingTextProps } from '@/components/ui/pending';
import { Skeleton } from '@/components/ui/Skeleton';
import { InheritedMarker } from '@/components/register/InheritedMarker';
import { cn } from '@/lib/cn';
import { fitTextareaHeight, refitOnWidthChange } from '@/lib/fitTextareaHeight';
import { formatCurrency } from '@/lib/money';

import { NotesFieldCaption } from '../../../../bank-edit/fields/NotesFieldCaption';
import { DateField } from '../../../../components/DateField';
import { ACTION_PICKER_ENTRIES, AMOUNT_SIGN_HINT, SHARES_SIGN_RULE, type FieldKey } from '../../../../investment-edit/actionLayout';
import { AmountField } from '../../../../investment-edit/fields/AmountField';
import {
    CATEGORY_PLACEHOLDER, transferPlaceholder,
} from '../../../../investment-edit/fields/pickerEligibility';
import { PriceField } from '../../../../investment-edit/fields/PriceField';
import { SharesField } from '../../../../investment-edit/fields/SharesField';
import { TransferAmountField } from '../../../../investment-edit/fields/TransferAmountField';
import { TransferSourceField } from '../../../../investment-edit/fields/TransferField';
import type { FifoPreview } from '../../../../investment-edit/fields/useFifoPreview';
import { feeHint } from '../../../../investment-edit/fieldHints';
import type { InvestmentTxnEditor } from '../../../../investment-edit/hooks/useInvestmentTxnEditor';
import { securityLabel } from '../../../../investment-edit/securityRanking';
import { LotCard } from './LotCard';
import { MergeCandidates } from './MergeCandidates';
import { PhonePayeeField } from './PhonePayeeField';
import { FeeRow, TagsRow } from './PhonePickerFields';
import { pickedAccountText } from './pickedAccountText';
import { PickerRow } from './PickerRow';
import { SignKey } from './SignKey';
import { SimilarChips } from './SimilarChips';
import { TaxDateField } from './TaxDateField';
import type { InvestmentPicker, InvestmentSheetModel } from './useInvestmentSheetModel';
import { useSignedFigure } from './useSignedFigure';

type Picker = InvestmentPicker;

/** The memo's tallest fit: four lines of 24 px text, 10 px padding above and below, 1 px borders. */
const MEMO_MAX_PX = 118;

/**
 * The investment editor's form, for a frame to put in its body (EditorSheetFrame's
 * `bodySections`): the investment sheet's own, and the series editor's fire mode. Over a
 * `useInvestmentSheetModel`; the picker sheets its rows open are `InvestmentPickerSheets`, which
 * the frame draws beside itself.
 */
export function InvestmentSheetFields({
    model, ledgerId, isTradeCommission, amountNote = null, taxDate = true, onEnter,
}: {
    model: InvestmentSheetModel;
    ledgerId: string;
    isTradeCommission: boolean;
    amountNote?: string | null;
    taxDate?: boolean;
    /** Return in a text field: the editor's Save is pressed. */
    onEnter: () => void;
}) {
    return (
        <EditorFields
            editor={model.editor}
            ledgerId={ledgerId}
            isTradeCommission={isTradeCommission}
            amountNote={amountNote}
            taxDate={taxDate}
            lots={model.lots}
            onPick={model.setPicking}
            onEnter={onEnter}
        />
    );
}

/**
 * The form: the header-level fields on every action, then the action's own, by the
 * action x field matrix (`editor.fieldKeys`, the desktop's order).
 */
function EditorFields({
    editor, ledgerId, isTradeCommission, amountNote, taxDate, lots, onPick, onEnter,
}: {
    editor: InvestmentTxnEditor;
    ledgerId: string;
    isTradeCommission: boolean;
    amountNote: string | null;
    taxDate: boolean;
    lots: FifoPreview;
    onPick: (picker: Picker) => void;
    /** Return in a text field: the editor's Save is pressed. */
    onEnter: () => void;
}) {
    const { draft, errors, action, pending, currency, notes } = editor;
    const { inherited, inheritedFrom, memoInheriting, tagsInheriting } = notes;
    const sizeClass = useFieldSizeClass();
    const dateId = useId();
    const checkNumberId = useId();
    const memoId = useId();
    const memoFromId = useId();
    const pickedAction = ACTION_PICKER_ENTRIES.find((e) => e.action === action);

    // The memo grows with its text (or its placeholder while empty) to four lines, and is fitted
    // again when its width changes and wraps the text differently (lib/fitTextareaHeight).
    const memoRef = useRef<HTMLTextAreaElement | null>(null);
    useEffect(() => {
        if (memoRef.current !== null) fitTextareaHeight(memoRef.current, MEMO_MAX_PX);
    }, [draft.memo, memoInheriting, inherited?.memo]);
    useEffect(() => {
        const el = memoRef.current;
        return el === null ? undefined : refitOnWidthChange(el, MEMO_MAX_PX);
    }, []);

    // Return presses Save as Enter does on the desktop, from the text fields and the memo (whose
    // line break is Shift+Return, on a keyboard that has one).
    const returnPresses = (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        if (e.key !== 'Enter' || e.shiftKey || e.defaultPrevented) return;
        e.preventDefault();
        onEnter();
    };

    return (
        <>
            <PickerRow
                label="Action"
                value={pickedAction?.label ?? null}
                placeholder="Pick action…"
                pending={pending}
                onOpen={() => onPick('action')}
            />

            <DateField
                id={dateId}
                label="Date"
                value={draft.postedAt}
                // A cleared date is not taken: the field keeps the one it had.
                onChange={(next) => { if (next !== '') editor.setPostedAt(next); }}
                pending={pending}
                error={errors.postedAt ?? null}
            />

            {taxDate ? (
                <TaxDateField value={draft.transactedAt} onChange={editor.setTransactedAt} pending={pending} />
            ) : null}

            <div className="flex min-w-0 flex-col gap-1 text-xs">
                <FieldLabel htmlFor={checkNumberId}>Check #</FieldLabel>
                <input
                    id={checkNumberId}
                    type="text"
                    enterKeyHint="done"
                    value={draft.checkNumber}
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
                    value={draft.payee}
                    onChange={editor.setPayee}
                    payees={editor.payees}
                    pending={pending}
                    onEnter={onEnter}
                />
                {/* Recall chips, under the payee as on the desktop: offered on every action, and
                    a chip shows "→ account" only where a tap will apply it. */}
                <SimilarChips
                    suggestions={editor.recallSuggestions}
                    accountPaths={editor.accountPaths}
                    pending={pending}
                    showsCounterparty={(s) => editor.canApplyCounterparty(s.counterpartyAccountId)}
                    onApply={editor.applyRecalled}
                />
            </div>

            <div className="flex min-w-0 flex-col gap-1 text-xs">
                <NotesFieldCaption
                    htmlFor={memoId}
                    fromId={memoFromId}
                    label="Memo"
                    otherSide={inheritedFrom}
                    inheriting={memoInheriting}
                />
                <span className="relative block">
                    {memoInheriting ? (
                        <InheritedMarker
                            from={inheritedFrom}
                            className="pointer-events-none absolute left-3 top-fixed-18px"
                        />
                    ) : null}
                    {/* A textarea, not an input: an input drops a stored line break from its value, so the
                        next keystroke saved the memo without it. It grows to four lines, as the bank
                        editor's does, and scrolls past them. Return presses Save. */}
                    <textarea
                        id={memoId}
                        ref={memoRef}
                        rows={1}
                        enterKeyHint="done"
                        value={draft.memo}
                        onChange={(e) => editor.setMemo(e.target.value)}
                        onKeyDown={returnPresses}
                        aria-describedby={memoInheriting ? memoFromId : undefined}
                        placeholder={memoInheriting ? inherited!.memo! : '(optional)'}
                        className={cn(
                            'block min-h-control-48px w-full resize-none overflow-y-auto rounded border border-border bg-surface py-2.5 pr-2 text-xs leading-6 placeholder:text-text-subtle',
                            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                            'aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
                            'pl-2',
                            sizeClass,
                            memoInheriting && 'pl-10',
                        )}
                        {...pendingTextProps<HTMLTextAreaElement>(pending)}
                    />
                </span>
            </div>

            <TagsRow
                tags={draft.tags}
                placeholderTags={inherited?.tags}
                inheritedFrom={inheritedFrom}
                inheriting={tagsInheriting}
                withinLimit={editor.tagsWithinLimit}
                pending={pending}
                onOpen={() => onPick('tags')}
            />

            {/* Settled rows this fresh row could fold into (self-hides when there are none),
                after Tags as on the desktop. The cards carry amounts, so they wait for the
                brokerage's currency. */}
            {currency !== null ? (
                <MergeCandidates
                    candidates={editor.merge.candidates}
                    accountPaths={editor.accountPaths}
                    currency={currency}
                    selectedHeaderId={editor.merge.armedHeaderId}
                    pending={pending}
                    onSelect={editor.merge.toggle}
                />
            ) : null}

            {action ? (
                <>
                    {editor.fieldKeys.map((key) => (
                        <Fragment key={key}>
                            {actionField(key, {
                                editor, ledgerId, isTradeCommission, amountNote, action, onPick,
                            })}
                        </Fragment>
                    ))}
                    <LotCard preview={lots} />
                </>
            ) : (
                // No action yet: the figure the row came with, read-only, so its sign and size are
                // in view while one is chosen (as the desktop's editor shows it).
                <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 px-0.5 text-[0.8125rem]">
                    <span className="uppercase tracking-wide text-text-subtle">Amount</span>
                    <span className={cn('font-mono text-[0.9375rem] tabular-nums text-text', (draft.amount ?? 0) < 0 && 'text-state-danger')}>
                        {draft.amount === null
                            ? '—'
                            : currency === null
                                ? <Skeleton className="inline-block h-fixed-12px w-fixed-80px align-middle" />
                                : formatCurrency(draft.amount, currency)}
                    </span>
                    <span className="text-text-subtle">— pick an action to see its fields.</span>
                </div>
            )}
        </>
    );
}

/** One field of the action's layout, by its key: the desktop's component for it. */
function actionField(
    key: FieldKey,
    p: {
        editor: InvestmentTxnEditor;
        ledgerId: string;
        isTradeCommission: boolean;
        amountNote: string | null;
        action: NonNullable<InvestmentTxnEditor['action']>;
        onPick: (picker: Picker) => void;
    },
): ReactNode {
    const { editor, action, onPick } = p;
    const { draft, errors, pending, currency, accounts, accountPaths } = editor;
    switch (key) {
        case 'security': {
            const security = editor.securities.find((s) => s.id === draft.securityId);
            return (
                <PickerRow
                    label="Security"
                    value={security ? securityLabel(security) : null}
                    placeholder="Ticker or name…"
                    error={errors.security ?? null}
                    pending={pending}
                    onOpen={() => onPick('security')}
                />
            );
        }
        case 'shares':
            return <SharesFigure editor={editor} action={action} />;
        case 'price':
            return (
                <PriceField
                    value={draft.price}
                    currency={currency}
                    onChange={editor.setPrice}
                    error={errors.price ?? null}
                    pending={pending}
                />
            );
        case 'amount':
            return (
                <>
                    <AmountFigure editor={editor} action={action} note={p.amountNote} />
                    {editor.transferSide !== null && currency !== null ? (
                        <TransferAmountField
                            ledgerId={p.ledgerId}
                            side={editor.transferSide}
                            currency={currency}
                            date={draft.postedAt}
                            amount={draft.amount}
                            value={draft.transferAmount ?? null}
                            fixed={draft.transferAmountFixed === true}
                            onChange={editor.setTransferAmount}
                            error={editor.transferAmountError}
                            pending={pending}
                        />
                    ) : null}
                </>
            );
        case 'category':
            return (
                <PickerRow
                    label="Category"
                    value={pickedAccountText(accounts, accountPaths, draft.categoryAccountId)}
                    placeholder={CATEGORY_PLACEHOLDER}
                    error={errors.category ?? null}
                    pending={pending}
                    onOpen={() => onPick('category')}
                />
            );
        case 'transfer': {
            const shares = action === 'transfer_shares';
            return (
                <>
                    {editor.transferFrom !== null ? <TransferSourceField name={editor.transferFrom} /> : null}
                    <PickerRow
                        label={shares ? 'Transfer shares to' : 'Transfer to / from'}
                        value={pickedAccountText(accounts, accountPaths, draft.transferAccountId)}
                        placeholder={transferPlaceholder(shares)}
                        error={errors.transfer ?? null}
                        pending={pending}
                        onOpen={() => onPick('transfer')}
                    />
                </>
            );
        }
        case 'fee':
            return (
                <FeeRow
                    category={pickedAccountText(accounts, accountPaths, draft.feeAccountId)}
                    currency={currency}
                    amount={draft.feeAmount}
                    onChangeAmount={editor.setFeeAmount}
                    error={errors.feeAmount ?? null}
                    hint={feeHint(p.isTradeCommission) ?? null}
                    pending={pending}
                    onOpen={() => onPick('fee')}
                />
            );
    }
}

/** Shares with its sign key: the input holds the count, the key holds the sign the action requires. */
function SharesFigure({ editor, action }: { editor: InvestmentTxnEditor; action: NonNullable<InvestmentTxnEditor['action']> }) {
    const signed = useSignedFigure({
        value: editor.draft.shares,
        onChange: editor.setShares,
        defaultNegative: SHARES_SIGN_RULE[action] === 'negative',
        resetKey: action,
    });
    const error = editor.errors.shares ?? null;
    return (
        <SharesField
            action={action}
            value={signed.magnitude}
            onChange={signed.onType}
            error={error}
            placesLimit={editor.sharesPlacesLimit}
            pending={editor.pending}
            leading={(
                <SignKey
                    label="Shares"
                    negative={signed.negative}
                    onFlip={signed.flip}
                    pending={editor.pending}
                    invalid={error !== null || editor.sharesPlacesLimit !== null}
                />
            )}
        />
    );
}

/**
 * Amount. Where the desktop's Amount has a sign of its own to choose (a dividend, a cash
 * transfer, a misc), a sign key sits at its edge as Shares has. Where it follows from the
 * trade (a Buy, a Sell and the rest), it has none: it is the figure itself, and a minus is
 * typed as on the desktop.
 */
function AmountFigure({
    editor, action, note,
}: {
    editor: InvestmentTxnEditor;
    action: NonNullable<InvestmentTxnEditor['action']>;
    note: string | null;
}) {
    const signedAmount = AMOUNT_SIGN_HINT[action] !== null;
    const signed = useSignedFigure({
        value: editor.draft.amount,
        onChange: editor.setAmount,
        defaultNegative: false,
        resetKey: action,
    });
    const error = editor.errors.amount ?? null;
    return (
        <AmountField
            action={action}
            value={signedAmount ? signed.magnitude : editor.draft.amount}
            currency={editor.currency}
            onChange={signedAmount ? signed.onType : editor.setAmount}
            error={error}
            pending={editor.pending}
            note={note}
            leading={signedAmount ? (
                <SignKey
                    label="Amount"
                    negative={signed.negative}
                    onFlip={signed.flip}
                    pending={editor.pending}
                    invalid={error !== null}
                />
            ) : undefined}
        />
    );
}
