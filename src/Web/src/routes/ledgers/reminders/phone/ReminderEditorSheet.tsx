import { useId, useRef, useState, type ReactNode } from 'react';

import { ActionFooter } from '@/components/ui/ActionFooter';
import { FieldLabel } from '@/components/ui/FieldLabel';
import { FIELD_LABEL_CLASS, useFieldText } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import { buildRrule, humanizeRrule } from '@/lib/recurrence';

import { Mixed } from '../../home/Money';
import { BankPickerSheets } from '../../register/bank/phone/editor/BankPickerSheets';
import { BankSheetFields } from '../../register/bank/phone/editor/BankSheetFields';
import { HostStateSheet } from '../../register/investment/phone/HostStateSheet';
import { AccountCategorySheet } from '../../register/investment/phone/editor/AccountCategorySheet';
import { EditorFooter, type EditorReason, type EditorSummary } from '../../register/investment/phone/editor/EditorFooter';
import { EditorSheetFrame } from '../../register/investment/phone/editor/EditorSheetFrame';
import { InvestmentPickerSheets } from '../../register/investment/phone/editor/InvestmentPickerSheets';
import { InvestmentSheetFields } from '../../register/investment/phone/editor/InvestmentSheetFields';
import { pickedAccountText } from '../../register/investment/phone/editor/pickedAccountText';
import { PickerRow } from '../../register/investment/phone/editor/PickerRow';
import {
    CUSTOM_SCHEDULE_WARNING, EDITOR_LOAD_FAILED, NO_SOURCE_ACCOUNT, useReminderEditor, type ReminderEditorParams,
} from '../useReminderEditor';
import type { ScheduleValue } from '../useRecurrenceModel';
import { RecurrenceFields } from './RecurrenceFields';
import { useBankSeriesModel, useInvestmentSeriesModel } from './useSeriesSheetModels';

type Editor = ReturnType<typeof useReminderEditor>;

const ACCOUNT_PLACEHOLDER = 'Pick the account this reminder posts from…';

/**
 * The series editor on a phone: create or edit a reminder, bank or investment, as one full-height
 * sheet (the editor frame the register's sheets draw in). Over the same hook as the desktop's dialog
 * (`useReminderEditor`: its reads, its schedule, the series' version, the create and edit calls), so
 * a save sends the body the dialog sends. The kind still follows the source account: an investment
 * account makes an investment reminder, anything else a bank reminder.
 *
 * Sections, in the desktop's order, each under a caption:
 *   Account      a create from scratch only: a row that opens the account sheet
 *   Schedule     the recurrence over the shared model (`RecurrenceFields`), and the desktop's
 *                warning for a custom schedule it cannot show
 *   Transaction  a bank series: the bank editor sheet's fields with no Tax date (a template carries
 *                none), splits as line cards; an investment series: the investment sheet's fields
 *                in fire mode
 *
 * The footer is the editor footer: why Save is off, the payee and the rule with the template's
 * figure MUTED (an unposted amount is never red, ADR-0023 section H; an estimate reads with a
 * leading approximately sign), the refusal line, Cancel and Save. The schedule's own refusal ("A
 * start date is required.", "The end date must be on or after the start date.") is named when Save
 * is pressed and never switches Save off; it is the footer's refusal line, where the desktop draws an
 * alert above the sections, and the server's refusal takes the same place. Use current (a version
 * conflict) seats the sheet again from the series as it is now.
 *
 * Reading and a failed read are the same sheet's frame with only Close, in the desktop's words
 * (no Retry, as on the desktop).
 */
export function ReminderEditorSheet(params: ReminderEditorParams) {
    const { ledgerId, onClose } = params;
    const editor = useReminderEditor({ ...params, conflictPlacement: 'sheet' });
    const heading = editor.isEdit ? 'Edit reminder' : 'New reminder';
    const subtitle = editor.sourceAccount?.name;

    return (
        <>
            {renderBody()}
            {/* Last, so it is drawn over the sheet whose save it answers. */}
            {editor.conflict.dialog}
        </>
    );

    function renderBody(): ReactNode {
        if (editor.loading || editor.loadError) {
            return (
                <HostStateSheet heading={heading} subtitle={subtitle} headerClose={false} onClose={onClose}>
                    <div className="p-4">
                        {editor.loadError ? (
                            <p role="alert" className="text-base text-state-danger">{EDITOR_LOAD_FAILED}</p>
                        ) : (
                            <p className="text-base text-text-muted">Loading…</p>
                        )}
                    </div>
                </HostStateSheet>
            );
        }
        if (editor.sourceId !== null && editor.kind !== null && editor.currency !== null) {
            return editor.kind === 'bank' ? (
                <BankSeries
                    key={editor.seat}
                    editor={editor}
                    ledgerId={ledgerId}
                    sourceId={editor.sourceId}
                    currency={editor.currency}
                    heading={heading}
                    onClose={onClose}
                />
            ) : (
                <InvestmentSeries
                    key={editor.seat}
                    editor={editor}
                    ledgerId={ledgerId}
                    sourceId={editor.sourceId}
                    currency={editor.currency}
                    heading={heading}
                    onClose={onClose}
                />
            );
        }
        if (editor.showSourcePicker) {
            // No source yet: the Account row alone, until one is picked.
            return (
                <SeriesFrame
                    editor={editor}
                    heading={heading}
                    onClose={onClose}
                    transaction={null}
                    footer={(
                        <ActionFooter
                            layout="stacked"
                            cancel={{ label: 'Cancel', onClick: onClose, pending: editor.submitting }}
                        />
                    )}
                />
            );
        }
        return (
            <HostStateSheet heading={heading} subtitle={subtitle} headerClose={false} onClose={onClose}>
                <div className="p-4">
                    <p role="alert" className="text-base text-state-danger">{NO_SOURCE_ACCOUNT}</p>
                </div>
            </HostStateSheet>
        );
    }
}

/** The rule as words, with no dates ("Every week on Mon, Fri"): the footer's second line. */
function scheduleRule(schedule: ScheduleValue): string {
    return humanizeRrule(buildRrule(schedule.recurrence), schedule.startDate);
}

/**
 * The footer's summary of a series: the transaction's headline, the rule in place of the line the
 * register's footer holds, and the template's figure, muted (never red: it is not posted). An
 * estimate's figure is approximate, and says so.
 */
function seriesSummary(
    base: { headline: string; figureLabel: string; figure: string | null; mixed?: boolean },
    rule: string,
    approximate: boolean,
): EditorSummary {
    return {
        headline: base.headline,
        detail: rule,
        figureLabel: base.figureLabel,
        figure: base.mixed === true ? <Mixed /> : base.figure !== null && approximate ? `≈${base.figure}` : base.figure,
        figureTone: 'muted',
    };
}

/** The frame every state of the editor draws in: the heading, an Account row when the source is
 *  still to pick, then Schedule and Transaction once there is one. */
function SeriesFrame({
    editor, heading, onClose, transaction, footer, besideSheets,
}: {
    editor: Editor;
    heading: string;
    onClose: () => void;
    /** The Transaction section's fields; null while no source is picked, which leaves the sheet at
     *  its Account row. */
    transaction: ReactNode | null;
    footer: ReactNode;
    besideSheets?: ReactNode;
}) {
    const [pickingAccount, setPickingAccount] = useState(false);
    const rowId = useId();
    const { sourceAccount, accounts, accountPaths, submitting } = editor;
    const ready = transaction !== null;

    return (
        <EditorSheetFrame
            title={heading}
            subtitle={sourceAccount?.name}
            pending={submitting}
            onClose={onClose}
            bodySections={(
                <>
                    {editor.showSourcePicker ? (
                        <Section caption="Account">
                            <PickerRow
                                label="Posts from"
                                caption={<FieldLabel htmlFor={rowId} className="sr-only">Posts from</FieldLabel>}
                                id={rowId}
                                value={pickedAccountText(accounts, accountPaths, editor.picked)}
                                placeholder={ACCOUNT_PLACEHOLDER}
                                pending={submitting}
                                onOpen={() => setPickingAccount(true)}
                            />
                            <Note tone="muted">
                                An investment account makes an investment reminder; anything else, a bank reminder.
                            </Note>
                        </Section>
                    ) : null}
                    {ready ? (
                        <>
                            <Section caption="Schedule" bordered={editor.showSourcePicker}>
                                {editor.customSchedule ? (
                                    <Note tone="warning">{CUSTOM_SCHEDULE_WARNING}</Note>
                                ) : null}
                                <RecurrenceFields
                                    value={editor.schedule}
                                    onChange={editor.setSchedule}
                                    pending={submitting}
                                    estimateEligible={editor.estimateEligible}
                                    // Its line names the money received in, or sent from, the other account.
                                    transferAcrossCurrencies={
                                        editor.kind === 'bank' && editor.secondSide !== null && editor.currency !== null
                                            ? {
                                                accountName: editor.secondSide.accountName,
                                                fromCurrency: editor.currency,
                                                toCurrency: editor.secondSide.currency,
                                                direction: editor.secondSide.direction,
                                            }
                                            : null}
                                />
                            </Section>
                            <Section caption="Transaction" bordered>{transaction}</Section>
                        </>
                    ) : null}
                </>
            )}
            footer={footer}
            besideSheets={(
                <>
                    {pickingAccount ? (
                        <AccountCategorySheet
                            title="Posts from"
                            searchPlaceholder={ACCOUNT_PLACEHOLDER}
                            accounts={accounts}
                            isEligible={(a) => !a.isSystem && a.accountType !== 'category'}
                            frequent={null}
                            valueId={editor.picked}
                            onPick={(id) => { editor.setPicked(id); setPickingAccount(false); }}
                            onClose={() => setPickingAccount(false)}
                        />
                    ) : null}
                    {besideSheets}
                </>
            )}
        />
    );
}

/** One section of the sheet under its caption, a rule above it when something precedes it. */
function Section({
    caption, bordered = false, children,
}: {
    caption: string;
    bordered?: boolean;
    children: ReactNode;
}) {
    const text = useFieldText();
    const headingId = useId();
    return (
        <section
            aria-labelledby={headingId}
            className={cn('flex min-w-0 flex-col gap-4', bordered && 'border-t border-border pt-4')}
        >
            <h3
                id={headingId}
                className={cn(FIELD_LABEL_CLASS, text.label, 'text-sm font-bold leading-4 text-text')}
            >
                {caption}
            </h3>
            {children}
        </section>
    );
}

/** A line of explanation under a control, at the phone's note size. */
function Note({ tone, children }: { tone: 'muted' | 'warning'; children: ReactNode }) {
    const { note } = useFieldText();
    return (
        <p
            className={cn(
                'text-xs text-text-muted',
                note,
                tone === 'warning' && 'rounded bg-state-warning-soft px-2 py-1.5',
            )}
        >
            {children}
        </p>
    );
}

interface SeriesProps {
    editor: Editor;
    ledgerId: string;
    sourceId: string;
    currency: string;
    heading: string;
    onClose: () => void;
}

/** A bank series: the bank editor sheet's model and fields inside the series frame. */
function BankSeries({ editor, ledgerId, sourceId, currency, heading, onClose }: SeriesProps) {
    const model = useBankSeriesModel({ editor, ledgerId, sourceId, currency });
    const bank = model.editor;
    const saveRef = useRef<HTMLButtonElement | null>(null);

    // A reason about one split line points at it: a tap scrolls to its card and opens its sheet.
    const reasons: EditorReason[] = bank.reasonItems.map((item) => (
        item.postingKey !== null && bank.postings.length > 1
            ? { text: item.text, onSelect: () => model.openLine(item.postingKey!) }
            : item.text
    ));
    const estimating = editor.estimateEligible && editor.schedule.estimateSampleCount !== null;

    return (
        <SeriesFrame
            editor={editor}
            heading={heading}
            onClose={onClose}
            transaction={(
                <div className="flex flex-col gap-4">
                    <BankSheetFields
                        model={model}
                        ledgerId={ledgerId}
                        taxDate={false}
                        onEnter={() => saveRef.current?.click()}
                    />
                </div>
            )}
            footer={(
                <EditorFooter
                    reasons={reasons}
                    summary={seriesSummary(bank.summaryFor(true), scheduleRule(editor.schedule), estimating)}
                    saveError={editor.error}
                    onCancel={onClose}
                    onSave={bank.save}
                    saveRef={saveRef}
                    saveLabel={bank.saveLabel}
                    savingLabel={bank.savingLabel}
                    saveBlocked={bank.saveBlocked}
                    pending={model.pending}
                    submittingNow={bank.submittingNow}
                />
            )}
            besideSheets={<BankPickerSheets model={model} ledgerId={ledgerId} />}
        />
    );
}

/** An investment series: the investment sheet's model and fields, in fire mode, inside the series frame. */
function InvestmentSeries({ editor, ledgerId, sourceId, currency, heading, onClose }: SeriesProps) {
    const isTradeCommission = editor.sourceAccount?.isTradeCommission ?? false;
    const model = useInvestmentSeriesModel({ editor, ledgerId, sourceId, currency }, isTradeCommission, onClose);
    const investment = model.editor;
    const saveRef = useRef<HTMLButtonElement | null>(null);
    const { summary } = model;
    return (
        <SeriesFrame
            editor={editor}
            heading={heading}
            onClose={onClose}
            transaction={(
                <div className="flex flex-col gap-4">
                    <InvestmentSheetFields
                        model={model}
                        ledgerId={ledgerId}
                        isTradeCommission={isTradeCommission}
                        taxDate={false}
                        onEnter={() => saveRef.current?.click()}
                    />
                </div>
            )}
            footer={(
                <EditorFooter
                    reasons={investment.reasons}
                    summary={summary === null ? null : seriesSummary(summary, scheduleRule(editor.schedule), false)}
                    saveError={editor.error}
                    onCancel={onClose}
                    onSave={investment.save}
                    saveRef={saveRef}
                    saveLabel={investment.saveLabel}
                    savingLabel={investment.savingLabel}
                    saveBlocked={investment.saveBlocked}
                    pending={investment.pending}
                    submittingNow={investment.submittingNow}
                />
            )}
            besideSheets={<InvestmentPickerSheets model={model} ledgerId={ledgerId} />}
        />
    );
}
