import type { ReactNode, Ref } from 'react';

import { ActionFooter } from '@/components/ui/ActionFooter';
import { FIELD_ERROR_CLASS, PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { PendingLabel } from '@/components/ui/PendingLabel';
import { usePendingButtonProps } from '@/components/ui/pending';
import { cn } from '@/lib/cn';

import { MAX_REASONS, reasonLines } from './reasonLines';

/**
 * How the footer's figure is coloured: the register's pairing for a posted amount (a debit is
 * `danger`, a credit `default`), and `muted` for a figure that is not posted yet (a series'
 * amount, ADR-0023 §H, Reach), never red.
 */
export type EditorFigureTone = 'default' | 'danger' | 'muted';

/**
 * What the footer says about the transaction: one line saying what it would be, and the figure
 * it comes to. Neutral: the investment editor's `InvestmentSummary` and the bank editor's
 * `BankSummary` both fit it as they are, so each editor decides its own words and the footer
 * only draws them.
 */
export interface EditorSummary {
    headline: string;
    /** Under the headline; nothing is drawn for the empty string. */
    detail: string;
    /** The caption over the figure: "Amount", "Total basis carried". */
    figureLabel: string;
    /** The figure as text, or the marker standing in for one ("mixed" across currencies);
     *  null or undefined while there is none, drawn as a dash. */
    figure?: ReactNode;
    /** Absent reads `default`. */
    figureTone?: EditorFigureTone;
}

/**
 * One reason Save is off. A bare string is the sentence alone; an object with `onSelect` is a
 * reason that points somewhere (a split line's problem): it is drawn as a button and the press
 * goes there (ADR-0134 C23).
 */
export type EditorReason = string | { text: string; onSelect?: () => void };

const TONE_CLASS: Record<EditorFigureTone, string> = {
    default: 'text-text',
    danger: 'text-state-danger',
    muted: 'text-text-muted',
};

/**
 * One line saying what the transaction would be, and the figure it comes to. The detail is
 * set in the text face, as the register prints a row's shares and price; the figure it comes
 * to is in the mono face the register gives an amount.
 */
function SummaryRow({ summary }: { summary: EditorSummary }) {
    return (
        <div className="flex min-h-fixed-46px items-end justify-between gap-3">
            <div className="min-w-0">
                <p className="truncate text-[0.9375rem] font-semibold leading-5 text-text">{summary.headline}</p>
                {summary.detail !== '' ? (
                    <p className="truncate text-[0.8125rem] leading-[1.3] text-text-muted">{summary.detail}</p>
                ) : null}
            </div>
            <div className="flex-none text-right">
                <p className="text-[0.8125rem] leading-4 text-text-muted">{summary.figureLabel}</p>
                <p
                    className={cn(
                        'font-mono text-xl font-semibold leading-[1.3] tabular-nums',
                        TONE_CLASS[summary.figureTone ?? 'default'],
                    )}
                >
                    {summary.figure ?? '—'}
                </p>
            </div>
        </div>
    );
}

/**
 * Why Save is off, as the footer prints it: plain text in the error colour, as a field's error
 * is on the desktop; the first `MAX_REASONS`, then "and N more". A reason with an `onSelect`
 * is a button over the same line (the press holds as any other, pending.ts), at the 44px touch
 * height: the line keeps its 13px text and gains the target (a keyed reason is never a smaller button).
 */
function ReasonList({
    reasons, pending, className,
}: {
    reasons: readonly EditorReason[];
    pending: boolean;
    className?: string;
}) {
    const pendingProps = usePendingButtonProps();
    const items = reasons.map((r) => (typeof r === 'string' ? { text: r } : r));
    // reasonLines caps and counts; the first MAX_REASONS lines are the first MAX_REASONS reasons,
    // and the "and N more" line after them points at nothing.
    const lines = reasonLines(items.map((i) => i.text));
    if (lines.length === 0) return null;
    return (
        <ul aria-label="Why this cannot be saved" className={cn('flex flex-col gap-1', className)}>
            {lines.map((line, i) => {
                const onSelect = i < MAX_REASONS ? items[i]?.onSelect : undefined;
                const textClass = cn(FIELD_ERROR_CLASS, PHONE_FIELD_TEXT.note);
                return (
                    <li key={`${i}:${line}`} className={onSelect === undefined ? textClass : undefined}>
                        {onSelect === undefined ? line : (
                            <button
                                type="button"
                                {...pendingProps(pending, onSelect)}
                                className={cn(
                                    textClass, 'flex min-h-control-44px w-full items-center rounded text-left',
                                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                                    'aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
                                )}
                            >
                                {line}
                            </button>
                        )}
                    </li>
                );
            })}
        </ul>
    );
}

/**
 * The phone editor's footer, kept in view under the scrolling form: why Save is off, the
 * summary, the server's last refusal, a host's leading action (Skip), and Cancel with the
 * primary button, full width at the touch height (ActionFooter, stacked).
 *
 * The primary is pressed from a field's Return through `saveRef`, so the press holds it as a
 * tap does (pending.ts).
 *
 * With a merge candidate armed (`folding`) the primary reads as the long label it is and takes
 * the row; Cancel keeps a narrow share.
 */
export function EditorFooter({
    reasons, summary, saveError, leading, cancelLabel = 'Cancel', onCancel, onSave, saveRef,
    saveLabel, savingLabel, saveBlocked, pending, submittingNow, folding = false,
}: {
    /** Why Save is off (the hook's list), in full; the footer caps what it prints. */
    reasons: readonly EditorReason[];
    summary: EditorSummary | null;
    saveError: string | null;
    /** A host's own action beside Save, full width above the buttons (the reminders' Skip). */
    leading?: ReactNode;
    cancelLabel?: string;
    onCancel: () => void;
    onSave: () => void;
    saveRef: Ref<HTMLButtonElement>;
    saveLabel: string;
    savingLabel: string;
    saveBlocked: boolean;
    pending: boolean;
    submittingNow: boolean;
    /** A merge candidate is armed: the summary is the fold's, and the buttons are Cancel and the fold. */
    folding?: boolean;
}) {
    // The reasons sit 10px above whatever follows them; with nothing after them the footer's
    // own gap above the buttons is the whole space.
    const followed = summary !== null || Boolean(saveError) || (leading !== undefined && leading !== null);
    return (
        <ActionFooter
            layout="stacked"
            narrowCancel={folding}
            summary={(
                <div className="flex flex-col">
                    <ReasonList reasons={reasons} pending={pending} className={followed ? 'mb-2.5' : undefined} />
                    {summary !== null ? <SummaryRow summary={summary} /> : null}
                    {saveError ? (
                        <p
                            role="alert"
                            className={cn(
                                'mt-2.5 rounded border border-state-danger/40 bg-state-danger-soft px-2.5 py-2',
                                'text-[0.8125rem] leading-[1.4] text-state-danger',
                            )}
                        >
                            {saveError}
                        </p>
                    ) : null}
                    {leading !== undefined && leading !== null ? <div className="mt-2 flex flex-col">{leading}</div> : null}
                </div>
            )}
            cancel={{ label: cancelLabel, onClick: onCancel, pending }}
            confirm={{
                label: <PendingLabel pending={submittingNow} label={saveLabel} pendingLabel={savingLabel} />,
                onClick: onSave,
                disabled: saveBlocked,
                pending,
            }}
            confirmRef={saveRef}
            className="gap-3"
        />
    );
}
