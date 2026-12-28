import { Fragment, useEffect, useId, useRef, type ComponentProps } from 'react';

import { AddSecurityDialog } from '../components/AddSecurityDialog';
import { Button } from '@/components/ui/Button';
import { PendingLabel } from '@/components/ui/PendingLabel';
import { FieldLabel } from '@/components/ui/FieldLabel';
import { FieldSizeContext, NARROW_DIALOG_FIELD } from '@/components/ui/fieldSize';
import { pendingChoiceProps, pendingTextProps, usePendingButtonProps } from '@/components/ui/pending';
import { happenedInside } from '@/components/ui/popoverDismissal';
import { Skeleton } from '@/components/ui/Skeleton';
import { cn } from '@/lib/cn';
import { Typeahead } from '@/components/ui/Typeahead';
import { TagSelect } from '@/components/tags/TagSelect';
import { SimilarPayeesPanel } from '../bank-edit/fields/SimilarPayeesPanel';
import { DIALOG_NARROW_HINT_CHIP, DIALOG_NARROW_HINT_STRIP } from '../bank-edit/fields/hintChips';
import { NotesFieldCaption } from '../bank-edit/fields/NotesFieldCaption';
import { InheritedMarker } from '@/components/register/InheritedMarker';
import { DateField } from '../components/DateField';
import { fitTextareaHeight, refitOnWidthChange } from '@/lib/fitTextareaHeight';
import { formatCurrency } from '@/lib/money';
import type {
    AccountSummary,
    InvestmentMergeCandidate,
    LedgerInvestmentAction,
    PayeeSuggestion,
} from '@/lib/types';

import { ACTION_PICKER_ENTRIES, type FieldKey } from './actionLayout';
import { feeHint } from './fieldHints';
import { mergeCandidateParts } from './mergeCandidateParts';
import { mergeCandidateSpans } from './mergeCandidateSpans';
import type { SecondAmountSide } from '@/lib/secondAmount';
import {
    useInvestmentTxnEditor,
    type InvestmentTxnEditorMode,
    type InvestmentTxnEditorProps,
} from './hooks/useInvestmentTxnEditor';
import { tagLimitSentence, type InvestmentTxnDraft, type ValidationErrors } from './validation';

import { AmountField } from './fields/AmountField';
import { CategoryField } from './fields/CategoryField';
import { FeeField } from './fields/FeeField';
import { FifoPreviewPopover } from './fields/FifoPreviewPopover';
import { PriceField } from './fields/PriceField';
import { SecurityField } from './fields/SecurityField';
import { SharesField } from './fields/SharesField';
import { TransferField, TransferSourceField } from './fields/TransferField';
import { TransferAmountField } from './fields/TransferAmountField';

/** The memo's tallest fit, about four lines (the bank editor's cap): past it the field scrolls. */
const MEMO_MAX_PX = 96;

/** The memo grows with its text, so a narrow dialog sets its floor, not its height. */
const NARROW_DIALOG_MEMO = '@max-3xl/dialog:min-h-control-40px @max-3xl/dialog:text-sm';

/** A dialog inside an editor (the editors mark their container data-editing). */
const EDITOR_DIALOG = '[data-editing] [role="dialog"]';

/**
 * Investment register editor (ADR-0029): the desktop layout of the editor. The editor
 * speaks the action × field matrix natively rather than the bank-shape postings list.
 * Its logic (state, linked figures, validation, the save, Accept and merge, conflicts)
 * is `useInvestmentTxnEditor`, which any layout reads; this file is where the fields sit
 * on a register row or in a dialog, and the keys that cancel and save from a field.
 *
 * Three modes via the discriminated `mode` prop (see `InvestmentTxnEditorMode`): a new
 * transaction POSTs, an edit PATCHes the header, and a host-owned `fire` hands the
 * request to its host. Layout, validation, and per-field components are identical
 * across modes — only the save path differs.
 */
export type InvestmentTxnRowEditMode = InvestmentTxnEditorMode;

/**
 * Where the editor is hosted. `register` (the default) is a register row on the
 * register's template (`cols`). `dialog` is inside an EditorDialog: the same
 * form rows, filling the dialog, until the dialog is narrower than
 * `@3xl/dialog`; then every field takes its own row at touch size, and the
 * footer's Cancel and primary become 44px buttons side by side, as the bank
 * editor's dialog layout does.
 */
export type InvestmentTxnRowEditLayoutProps =
    | {
          layout?: 'register';
          /** Register grid template — the editor uses the same grid so
           * its rows align with the column-header strip above. */
          cols: string;
      }
    | { layout: 'dialog'; cols?: never };

export type InvestmentTxnRowEditProps = InvestmentTxnEditorProps & InvestmentTxnRowEditLayoutProps;

/**
 * The new-investment-txn editor. Lifecycle (NEW mode only this PR):
 * 1. User picks an action from the dropdown.
 * 2. Editor reveals the per-action fields per ACTION_LAYOUTS.
 * 3. User fills them in; the validation hook gates Save.
 * 4. Save posts to /investment-transactions; on 201, calls
 *    onCreated(headerId).
 */
export function InvestmentTxnRowEdit(props: InvestmentTxnRowEditProps) {
    const {
        ledgerId,
        accounts,
        isTradeCommission,
        // `layout` below is the action's field layout; this is the host's.
        layout: hostLayout = 'register',
        cols,
        footerLeading,
        onCancel,
        mode,
        amountNote = null,
        taxDate = true,
    } = props;
    const editor = useInvestmentTxnEditor(props);
    const {
        draft, errors, action, pending, currency, accountPaths, notes,
        recallSuggestions, canApplyCounterparty,
    } = editor;
    const { inherited, inheritedFrom, memoInheriting, tagsInheriting } = notes;
    const dialog = hostLayout === 'dialog';
    // The fields' touch size in a narrow dialog (components/ui/fieldSize).
    const fieldSize = dialog ? NARROW_DIALOG_FIELD : '';
    // A form row: its fields side by side, wrapping; one per row in a narrow
    // dialog.
    const formRow = dialog ? '@max-3xl/dialog:flex-col @max-3xl/dialog:items-stretch' : undefined;
    const actionId = useId();
    const dateId = useId();
    const taxDateId = useId();
    const checkNumberId = useId();
    const payeeId = useId();
    const tagsId = useId();
    const memoId = useId();
    const memoFromId = useId();
    const tagsFromId = useId();
    // Enter in a field presses Save (handleKeyDown, the memo), so the press
    // holds it as a click does (ADR-0023 §L).
    const saveRef = useRef<HTMLButtonElement | null>(null);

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

    /// Escape cancels and Enter saves, as they do on a bank row.
    function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
        // A dialog this editor opened (Add security) renders inside it, so its
        // keys bubble through here. They are that dialog's: Enter there submits
        // its form, and taking it here would save this transaction instead. A
        // dialog inside an editor is one an editor opened; the dialog this
        // editor may sit in holds the editor, so the key is still the editor's.
        if (happenedInside(event.nativeEvent, EDITOR_DIALOG)) return;
        const target = event.target as HTMLElement | null;

        // `defaultPrevented` is the guard, copied deliberately from the bank
        // editor: a picker that closed its own panel on Escape marks the event
        // (and stops it), and without the check a control that only marked it
        // would close the panel and then throw away the whole transaction behind
        // it on the same keystroke.
        //
        // While a save is pending the Escape is marked and refused, as the
        // pending Cancel it stands for refuses a press: the pending Save keeps
        // focus in the editor, so the key does reach here then. The mark keeps a
        // dialog this editor sits in open too.
        if (event.key === 'Escape' && !event.defaultPrevented) {
            event.preventDefault();
            if (pending) return;
            onCancel();
            return;
        }

        // Enter saves. The bank editor has had this on its text fields; here it
        // sits on the container so it works from any field, and the same
        // exclusions apply:
        //
        //   * defaultPrevented — a picker that consumed Enter to choose an option
        //     must not also submit the row behind it.
        //   * Shift+Enter — a newline in the memo textarea.
        //   * a textarea at all — Enter is a newline there, which is why the bank
        //     editor pairs it with the Shift check on that field specifically.
        //   * a button — Enter on a focused button is that button's click, and
        //     hijacking it would fire Save from Cancel.
        if (event.key !== 'Enter' || event.shiftKey || event.defaultPrevented) return;
        const tag = target?.tagName;
        if (tag === 'TEXTAREA' || tag === 'BUTTON') return;

        event.preventDefault();
        // Press Save rather than calling save: Save refuses an invalid
        // draft (disabled) and a save in flight (pending), and its press holds
        // it until the save it started has settled (ADR-0023 §L), so a second
        // Enter before the pending state renders sends nothing.
        saveRef.current?.click();
    }

    return (
        <FieldSizeContext.Provider value={fieldSize}>
        <div
            // A register row in the register; in a dialog there is no grid to
            // be a row of, so it is a named group, without the editing-row band.
            role={dialog ? 'group' : 'row'}
            aria-label={dialog ? 'Investment transaction' : 'New investment transaction'}
            onKeyDown={handleKeyDown}
            data-editing="true"
            data-creating={mode.kind === 'new' || undefined}
            style={dialog ? undefined : { gridTemplateColumns: cols }}
            // Editing-row styling mirrors the bank register's
            // TxnRowEdit container: accent borders top + bottom and
            // a soft accent background so the active row stands
            // apart from the surrounding rows. A dialog's body is the
            // frame instead: one fluid column, no band, no inset of its own.
            className={dialog
                ? 'grid grid-cols-[minmax(0,1fr)] items-start gap-2 py-2'
                : 'grid items-start gap-2 border-y border-accent/40 bg-accent-soft/10 px-3 py-2'}
        >
            {/* Row 1: action picker + dates + check#. Spans the full grid via a
                nested flex so the fields row below can use the register's column
                template. Labels sit ABOVE their fields, matching every other row
                in this editor. */}
            <div className={cn('col-span-full flex flex-wrap items-end gap-3 pb-2', formRow)}>
                <div className="flex flex-col gap-1 text-xs">
                    <FieldLabel htmlFor={actionId}>Action</FieldLabel>
                    <select
                        id={actionId}
                        value={action ?? ''}
                        aria-label="Action"
                        className={cn(
                            'h-control-28px rounded border border-border bg-surface px-2 text-xs',
                            'aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
                            fieldSize,
                        )}
                        {...pendingChoiceProps<HTMLSelectElement>(pending, { onChange: (e) => {
                            editor.pickAction((e.target.value || null) as LedgerInvestmentAction | null);
                        } })}
                    >
                        <option value="">Pick action…</option>
                        {ACTION_PICKER_ENTRIES.map(({ action: a, label, hint }) => (
                            <option key={a} value={a} title={hint}>
                                {label}
                            </option>
                        ))}
                    </select>
                </div>

                {/* The shared DateField, not a hand-rolled type="date".
                    Both editors were spelling the same input twice, and only
                    one of the two copies had the keyboard shortcuts — so `t`,
                    `y` and +/- worked on a bank row and silently did nothing on
                    an investment one. autoFocus is preserved: without it focus
                    stays on the register grid behind and the first keystroke
                    after opening a row goes nowhere. */}
                <div className="text-xs">
                    <DateField
                        id={dateId}
                        label="Date"
                        value={draft.postedAt}
                        onChange={editor.setPostedAt}
                        autoFocus
                        pending={pending}
                        error={errors.postedAt ?? null}
                    />
                </div>

                {/* Tax date, as entered. Blank = not entered, which the payload
                    builder sends as null; the implied tax date is then the
                    posted date. */}
                {/* "(optional)" goes in the LABEL, following Fee: a
                    `placeholder` is inert on type="date" — the browser's own
                    mm/dd/yyyy mask occupies that space — so the text inputs'
                    placeholder convention cannot carry it here. The hint rides
                    in DateField's tooltip alongside the shortcut list. */}
                {taxDate ? (
                    <div className="text-xs">
                        <DateField
                            id={taxDateId}
                            label="Tax date (optional)"
                            value={draft.transactedAt}
                            onChange={editor.setTransactedAt}
                            pending={pending}
                            hint="Blank = same as posted"
                        />
                    </div>
                ) : null}

                <div className="flex flex-col gap-1 text-xs">
                    <FieldLabel htmlFor={checkNumberId}>Check #</FieldLabel>
                    <input
                        id={checkNumberId}
                        type="text"
                        value={draft.checkNumber}
                        onChange={(e) => editor.setCheckNumber(e.target.value)}
                        placeholder="(optional)"
                        className={cn(
                            'h-control-28px w-fixed-96px rounded border border-border bg-surface px-2 text-xs',
                            'aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
                            fieldSize,
                            dialog && '@max-3xl/dialog:w-full',
                        )}
                        {...pendingTextProps<HTMLInputElement>(pending)}
                    />
                </div>

            </div>

            {/* Row 2: payee + memo (header-level, optional on every action). */}
            <div className={cn('col-span-full flex gap-3 pb-2', formRow)}>
                <div className="flex min-w-0 flex-1 flex-col gap-1 text-xs">
                    <FieldLabel htmlFor={payeeId}>Payee</FieldLabel>
                    {/* The same Typeahead the bank editor uses, over the same
                        ledger-wide payee list. With a bare text input, a payee
                        typed on a brokerage row has to be retyped exactly or it
                        silently becomes a second, near-identical entry in a
                        vocabulary that is ledger-wide, not per-register. */}
                    <Typeahead<PayeeSuggestion>
                        items={editor.payees}
                        value={draft.payee}
                        onChange={editor.setPayee}
                        getKey={(p) => p.name}
                        getLabel={(p) => p.name}
                        pending={pending}
                        aria-label="Payee"
                    />
                    {/* Recall chips, under the payee exactly as on a bank row.
                        Offered on every action: the payee is the repeated
                        thing, and it is applicable whatever the shape.

                        The counterparty half is applied only when there is a
                        category slot to put it in AND it is not a Holdings
                        sub-account — and the chip hides its "→ X" in exactly
                        the cases it will not apply it, so a chip never claims
                        to do something it then skips.

                        The fee slot is also a category counterparty, but which
                        of the two a suggestion meant is not recoverable from
                        the pair, so it lands on the category and the user moves
                        it if they meant the fee. */}
                    {recallSuggestions.length > 0 ? (
                        <SimilarPayeesPanel
                            suggestions={recallSuggestions}
                            accountPaths={accountPaths}
                            pending={pending}
                            dialog={dialog}
                            showsCounterparty={(s) =>
                                canApplyCounterparty(s.counterpartyAccountId)
                            }
                            onApply={editor.applyRecalled}
                        />
                    ) : null}
                </div>
                <div className="flex min-w-0 flex-[2] flex-col gap-1 text-xs">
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
                            className="pointer-events-none absolute left-2 top-[0.5625rem]"
                        />
                    ) : null}
                    {/* A textarea, as the bank editor's memo is: an input drops a stored line
                        break from its value, so the next keystroke saved the memo without it.
                        It grows with its text to four lines and scrolls past them. */}
                    <textarea
                        id={memoId}
                        ref={memoRef}
                        rows={1}
                        value={draft.memo}
                        onChange={(e) => editor.setMemo(e.target.value)}
                        // Enter commits, as it does from the bank editor's memo;
                        // Shift+Enter is the line break.
                        // There is no <form> here and no submit button, so without
                        // this the only way to save was to reach for the mouse.
                        // Guarded on validity for the same reason the button is
                        // disabled — Enter must not do what the button refuses.
                        onKeyDown={(e) => {
                            if (e.key !== 'Enter' || e.shiftKey) return;
                            e.preventDefault();
                            saveRef.current?.click();
                        }}
                        aria-describedby={memoInheriting ? memoFromId : undefined}
                        placeholder={memoInheriting ? inherited!.memo! : '(optional)'}
                        className={cn(
                            'block min-h-control-28px max-h-fixed-96px w-full resize-none overflow-y-auto rounded border border-border bg-surface py-1 pr-2 text-xs placeholder:text-text-subtle',
                            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                            'aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
                            memoInheriting ? 'pl-6' : 'pl-2',
                            dialog && NARROW_DIALOG_MEMO,
                        )}
                        {...pendingTextProps<HTMLTextAreaElement>(pending)}
                    />
                    </span>
                </div>
            </div>

            {/* Row 2b: tags (ADR-0009 — a property of the EVENT, so it applies
                to every action and sits with the header-level fields rather
                than among the action x field matrix below).

                Same component, same ledger dictionary and same create-on-
                first-use semantics as the bank editor, so a tag can reach an
                investment header from this surface, not only through the MCP
                bulk tool. One control for the whole event — the legs the
                action derives never carry their own, unlike a bank split's
                postings, which gained theirs in ADR-0103. */}
            <div className="col-span-full flex flex-col gap-1 pb-2 text-xs">
                <NotesFieldCaption
                    htmlFor={tagsId}
                    fromId={tagsFromId}
                    label="Tags"
                    otherSide={inheritedFrom}
                    inheriting={tagsInheriting}
                />
                <TagSelect
                    id={tagsId}
                    tags={draft.tags}
                    placeholderTags={inherited?.tags}
                    placeholderFrom={inheritedFrom}
                    maxCount={editor.tagCeiling}
                    allTags={editor.allTags}
                    onChange={editor.setTags}
                    pending={pending}
                    aria-label="Tags"
                    aria-describedby={tagsInheriting ? tagsFromId : undefined}
                />
                {!editor.tagsWithinLimit ? (
                    <p role="alert" className="text-[0.6875rem] text-state-danger">
                        {tagLimitSentence()}
                    </p>
                ) : null}
            </div>

            {/* Merge candidates — settled rows this fresh row could fold
                into (self-hides when there are none). Directly under Payee/
                Memo, mirroring the bank editor's placement. Its chips carry
                amounts, so it waits for the brokerage's currency. */}
            {currency !== null ? (
                <InvestmentMergeCandidatesPanel
                    candidates={editor.merge.candidates}
                    accountPaths={accountPaths}
                    currency={currency}
                    selectedHeaderId={editor.merge.armedHeaderId}
                    pending={pending}
                    dialog={dialog}
                    onSelect={editor.merge.toggle}
                />
            ) : null}

            {/* Row 3: action-specific fields, ordered by ACTION_LAYOUTS. */}
            {action ? (
                <>
                    <div className={cn('col-span-full flex flex-wrap gap-3', formRow)}>
                        {editor.fieldKeys.map((key) => renderField(key, {
                            action,
                            draft,
                            errors,
                            accounts,
                            frequent: editor.frequent,
                            securities: editor.securities,
                            holdingsSecurityIds: editor.holdingsSecurityIds,
                            brokerageAccountId: editor.brokerageId,
                            transferFrom: editor.transferFrom,
                            currency,
                            ledgerId,
                            transferSide: editor.transferSide,
                            transferAmountError: editor.transferAmountError,
                            sharesPlacesLimit: editor.sharesPlacesLimit,
                            setTransferAmount: editor.setTransferAmount,
                            amountNote,
                            isTradeCommission,
                            pending,
                            onCreateSecurity: editor.createSecurity.open,
                            setSecurityId: editor.setSecurityId,
                            // The Shares / Price / Amount link, one rule for every
                            // layout (linkedFigures.ts, ADR-0073 D2).
                            setAmount: editor.setAmount,
                            setShares: editor.setShares,
                            setPrice: editor.setPrice,
                            setCategoryAccountId: editor.setCategoryAccountId,
                            setTransferAccountId: editor.setTransferAccountId,
                            setFeeAccountId: editor.setFeeAccountId,
                            setFeeAmount: editor.setFeeAmount,
                        }))}
                    </div>
                    {/* A4.c.4: FIFO consumption preview. Renders only
                        on sell / sellx with a security + shares value;
                        component handles visibility internally. */}
                    <div className="col-span-full">
                        <FifoPreviewPopover
                            action={action}
                            brokerageAccountId={editor.brokerageId}
                            ledgerId={ledgerId}
                            securityId={draft.securityId}
                            sharesInput={draft.shares}
                            postedAt={draft.postedAt}
                            excludeHeaderId={editor.editHeaderId}
                            currency={currency}
                        />
                    </div>
                </>
            ) : (
                // No action picked yet — surface the bank-given
                // amount as read-only so the user has the sign +
                // magnitude in view while choosing an action. The
                // editable AmountField appears once an action is
                // selected (the per-action layout owns sign rules).
                <div className="col-span-full flex items-baseline gap-3 px-1 py-2 text-xs">
                    <span className="text-text-subtle uppercase tracking-wide">Amount</span>
                    <span className={`font-mono tabular-nums ${
                        // text-state-danger, not text-danger: index.css is Tailwind
                        // v4 CSS-first, so only declared --color-* names become
                        // utilities and --color-danger is not one. The class was
                        // inert, which left a negative amount in ordinary body text
                        // at exactly the moment its sign is what tells the user
                        // which action to pick.
                        (draft.amount ?? 0) < 0 ? 'text-state-danger' : ''
                    }`}>
                        {draft.amount === null
                            ? '—'
                            : currency === null
                                ? <Skeleton className="inline-block h-fixed-12px w-fixed-80px align-middle" />
                                : formatCurrency(draft.amount, currency)}
                    </span>
                    <span className="text-text-subtle">— pick an action to see its fields.</span>
                </div>
            )}

            {editor.createSecurity.isOpen ? (
                <AddSecurityDialog
                    ledgerId={ledgerId}
                    onClose={editor.createSecurity.close}
                    onCreated={editor.createSecurity.created}
                    // Pre-fill the dialog with whatever the user
                    // typed. Tickers are 1–5 letters; longer queries
                    // are clearly a name search, so route them to the
                    // Name field instead.
                    {...editor.createSecurity.prefill}
                />
            ) : null}

            {/* Bottom action row — harmonized with the bank editor (ADR-0023):
                an optional leading slot (e.g. the reminders Skip) on the left,
                Cancel + Save on the right, via the shared Button primitive. */}
            <div className={dialog
                ? 'col-span-full flex items-center justify-between gap-2 border-t border-border/30 pt-3 @max-3xl/dialog:flex-col @max-3xl/dialog:items-stretch @max-3xl/dialog:gap-2.5'
                : 'col-span-full -mx-3 flex items-center justify-between gap-2 border-t border-border/30 px-3 pt-2'}>
                <div className={cn('flex items-center gap-3', dialog && '@max-3xl/dialog:justify-between @max-3xl/dialog:empty:hidden')}>
                    {footerLeading}
                </div>
                <div className={cn('flex items-center gap-2', dialog && '@max-3xl/dialog:grid @max-3xl/dialog:grid-cols-2')}>
                    <Button type="button" variant="secondary" size="sm" onClick={onCancel} pending={pending}
                        className={dialog ? '@max-3xl/dialog:h-control-44px' : undefined}>
                        Cancel
                    </Button>
                    <Button
                        ref={saveRef}
                        type="button"
                        variant="primary"
                        size="sm"
                        className={dialog ? '@max-3xl/dialog:h-control-44px' : undefined}
                        onClick={editor.save}
                        // When folding into a merge candidate the editor's
                        // fields are discarded, so Save stays enabled purely
                        // on the merge stamp (mirrors bank). A save in flight
                        // makes it pending, not disabled.
                        disabled={editor.saveBlocked}
                        pending={pending}
                        // A disabled control that does not say why is a dead end:
                        // the validator already produces a message per field and
                        // nothing was showing them, so the only feedback was a
                        // button that would not press. Bank has done this since
                        // ADR-0023; same treatment, same source of truth.
                        title={editor.saveBlocked ? editor.reasons.join('\n') : undefined}
                    >
                        <PendingLabel
                            pending={editor.submittingNow}
                            label={editor.saveLabel}
                            pendingLabel={editor.savingLabel}
                        />
                    </Button>
                </div>
            </div>

            {/* The bank editor's error treatment: a bordered block on its own
                line BELOW the action row, not a bare span INSIDE that row,
                between the footer slot and Cancel — where a server message of
                any length fights the buttons for a flex row's width, and the
                thing you need to read is the thing that gets squeezed. */}
            {editor.saveError ? (
                <p
                    role="alert"
                    className={cn(
                        'col-span-full mt-2 rounded border border-state-danger/40 bg-state-danger-soft px-2 py-1 text-[0.6875rem] text-state-danger',
                        !dialog && '-mx-3',
                    )}
                >
                    {editor.saveError}
                </p>
            ) : null}
        </div>
        </FieldSizeContext.Provider>
    );
}

/**
 * Merge-candidates panel for the investment editor (mirrors the bank
 * MergeCandidatesPanel). Each chip reads like the candidate's register row,
 * in the register's order — date · action · payee · ticker · shares · amount —
 * with the register's action label, sign and number format, and a cash
 * transfer's other account after the payee as the bank chips show it. Without
 * the payee and the row's own values, a chip could not be matched to the row
 * it stands for. Toggling one arms/clears the merge. Picking a chip folds the
 * edited (fresh, needs-review) row into that candidate: the candidate is the
 * surviving winner, so there's no form pre-fill. Self-hides when there are no
 * candidates.
 */
function InvestmentMergeCandidatesPanel({
    candidates,
    accountPaths,
    currency,
    selectedHeaderId,
    pending,
    dialog,
    onSelect,
}: {
    candidates: readonly InvestmentMergeCandidate[];
    accountPaths: ReadonlyMap<string, string>;
    /** The brokerage's currency, the one its register formats amounts in. */
    currency: string;
    selectedHeaderId: string | null;
    /** The editor's save is in flight: the chips keep focus and refuse a pick (pending.ts). */
    pending: boolean;
    /** The editor is in its dialog layout: on a narrow dialog the chips
     *  take the touch size (bank-edit/fields/hintChips.ts). */
    dialog: boolean;
    onSelect: (candidate: InvestmentMergeCandidate) => void;
}) {
    const pendingProps = usePendingButtonProps();
    if (candidates.length === 0) return null;
    return (
        <div className={cn(
            'col-span-full flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-1 pb-2 text-[0.625rem]',
            dialog && DIALOG_NARROW_HINT_STRIP,
        )}>
            {/* "Merge candidates", matching the bank editor. It read
                "Possible matches" here, so the word "merge" appeared nowhere on
                the investment side at all — which is most of why merge was
                believed to be a bank-only feature. */}
            <span className="text-text-subtle">Merge candidates:</span>
            {candidates.map((c) => {
                const isSelected = selectedHeaderId === c.headerId;
                const parts = mergeCandidateParts(c, accountPaths, currency);
                return (
                    <button
                        key={c.headerId}
                        type="button"
                        aria-pressed={isSelected}
                        title={parts.title}
                        {...pendingProps(pending, () => onSelect(c))}
                        className={cn(
                            'inline-flex items-baseline gap-1 rounded border px-1.5 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
                            isSelected
                                ? 'border-accent bg-accent-soft text-accent'
                                : 'border-border bg-surface text-text hover:border-accent hover:bg-surface-muted',
                            dialog && DIALOG_NARROW_HINT_CHIP,
                        )}
                    >
                        {mergeCandidateSpans(parts).map((span) => span.node)}
                        {isSelected ? (
                            <span className="text-text-subtle" aria-hidden>✓</span>
                        ) : null}
                    </button>
                );
            })}
        </div>
    );
}

interface FieldRenderProps {
    action: LedgerInvestmentAction;
    draft: InvestmentTxnDraft;
    errors: ValidationErrors;
    accounts: readonly AccountSummary[];
    /** ADR-0043: the brokerage's most-used counterparties, pinned to
     *  the top of the Category / Transfer / Fee pickers. */
    frequent: import('@/lib/types').FrequentCounterpartiesResponse | null;
    securities: readonly import('@/lib/types').SecuritySummary[];
    /** Subset of `securities` that this brokerage account currently
     *  holds. Drives the picker's "holdings-first" ordering. */
    holdingsSecurityIds: ReadonlySet<string>;
    /** The draft's brokerage, the one the save sends (a transfer's source). */
    brokerageAccountId: string;
    /** A transfer of shares opened from its destination: its source's name, shown
     *  read-only beside the destination picker. Null otherwise. */
    transferFrom: string | null;
    /** The brokerage's currency, the one Amount, Fee and Price are typed in (ADR-0114
     *  D14, D15); null while the accounts load. */
    currency: string | null;
    ledgerId: string;
    /** The second amount's account, while it shows (ADR-0114 D14). */
    transferSide: SecondAmountSide | null;
    transferAmountError: string | null;
    /** Set while the typed share count has more places than the security allows. */
    sharesPlacesLimit: ComponentProps<typeof SharesField>['placesLimit'];
    setTransferAmount: (magnitude: number | null, fixed: boolean) => void;
    /** Amount's rounded-at-import note, in the Review editor (ADR-0114 D15). */
    amountNote: string | null;
    isTradeCommission: boolean;
    /** The editor's save is in flight: the fields are disabled. */
    pending: boolean;
    /** Opens the inline "+ Create new security" dialog, pre-filled
     *  with the user's typed query. */
    onCreateSecurity: (query: string) => void;
    setSecurityId: (next: string | null) => void;
    setShares: (next: number | null) => void;
    setPrice: (next: number | null) => void;
    setAmount: (next: number | null) => void;
    setCategoryAccountId: (next: string | null) => void;
    setTransferAccountId: (next: string | null) => void;
    setFeeAccountId: (next: string | null) => void;
    setFeeAmount: (next: number | null) => void;
}

/**
 * One-place dispatch from a field key to its component. Per
 * README.md design choice #1, the ACTION × field matrix is data;
 * this renderer just iterates over the per-action key list and
 * mounts the corresponding component.
 */
function renderField(key: FieldKey, p: FieldRenderProps) {
    switch (key) {
        case 'security':
            return (
                <div key={key} className="min-w-[12rem] flex-1">
                    <SecurityField
                        securities={p.securities}
                        valueId={p.draft.securityId}
                        onChangeId={p.setSecurityId}
                        error={p.errors.security ?? null}
                        pending={p.pending}
                        holdingsSecurityIds={p.holdingsSecurityIds}
                        onCreate={p.onCreateSecurity}
                    />
                </div>
            );
        case 'shares':
            return (
                <div key={key} className="min-w-[7rem]">
                    <SharesField
                        action={p.action}
                        value={p.draft.shares}
                        onChange={p.setShares}
                        error={p.errors.shares ?? null}
                        placesLimit={p.sharesPlacesLimit}
                        pending={p.pending}
                    />
                </div>
            );
        case 'price':
            return (
                <div key={key} className="min-w-[7rem]">
                    <PriceField
                        value={p.draft.price}
                        currency={p.currency}
                        onChange={p.setPrice}
                        error={p.errors.price ?? null}
                        pending={p.pending}
                    />
                </div>
            );
        case 'amount':
            return (
                <Fragment key={key}>
                    <div className="min-w-[8rem]">
                        <AmountField
                            action={p.action}
                            value={p.draft.amount}
                            currency={p.currency}
                            onChange={p.setAmount}
                            error={p.errors.amount ?? null}
                            pending={p.pending}
                            note={p.amountNote}
                        />
                    </div>
                    {/* Right of Amount, paired with it (on BuyXfr, SellXfr and
                        DividendXfr the trade amount, not the fee), while the transfer
                        account is a real account in another currency (ADR-0114 D14). */}
                    {p.transferSide !== null && p.currency !== null ? (
                        <div className="min-w-[8rem]">
                            <TransferAmountField
                                ledgerId={p.ledgerId}
                                side={p.transferSide}
                                currency={p.currency}
                                date={p.draft.postedAt}
                                amount={p.draft.amount}
                                value={p.draft.transferAmount ?? null}
                                fixed={p.draft.transferAmountFixed === true}
                                onChange={p.setTransferAmount}
                                error={p.transferAmountError}
                                pending={p.pending}
                            />
                        </div>
                    ) : null}
                </Fragment>
            );
        case 'category':
            return (
                <div key={key} className="min-w-[12rem] flex-1">
                    <CategoryField
                        accounts={p.accounts}
                        frequent={p.frequent}
                        valueId={p.draft.categoryAccountId}
                        onChangeId={p.setCategoryAccountId}
                        error={p.errors.category ?? null}
                        pending={p.pending}
                    />
                </div>
            );
        case 'transfer':
            return (
                <Fragment key={key}>
                    {p.transferFrom !== null ? (
                        <div className="min-w-[10rem]">
                            <TransferSourceField name={p.transferFrom} />
                        </div>
                    ) : null}
                    <div className="min-w-[12rem] flex-1">
                        <TransferField
                            accounts={p.accounts}
                            frequent={p.frequent}
                            brokerageAccountId={p.brokerageAccountId}
                            valueId={p.draft.transferAccountId}
                            onChangeId={p.setTransferAccountId}
                            error={p.errors.transfer ?? null}
                            pending={p.pending}
                            restrictToInvestment={p.action === 'transfer_shares'}
                        />
                    </div>
                </Fragment>
            );
        case 'fee':
            return (
                <div key={key} className="min-w-[14rem] flex-[1.2]">
                    <FeeField
                        accounts={p.accounts}
                        frequent={p.frequent}
                        feeAccountId={p.draft.feeAccountId}
                        onChangeFeeAccount={p.setFeeAccountId}
                        feeAmount={p.draft.feeAmount}
                        onChangeFeeAmount={p.setFeeAmount}
                        currency={p.currency}
                        error={p.errors.feeAmount ?? null}
                        contextualHint={feeHint(p.isTradeCommission)}
                        pending={p.pending}
                    />
                </div>
            );
    }
}
