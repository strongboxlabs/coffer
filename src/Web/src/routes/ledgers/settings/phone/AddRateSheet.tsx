import { useId } from 'react';

import { formatLedgerDateLong } from '@/lib/dates';
import { formatFxRate } from '@/lib/money';
import type { FxPair } from '@/lib/types';
import { ActionFooter } from '@/components/ui/ActionFooter';
import { FIELD_LABEL_CLASS, PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { FieldLabel } from '@/components/ui/FieldLabel';
import { Input } from '@/components/ui/Input';
import { cn } from '@/lib/cn';

import { EditorSheetFrame } from '../../register/investment/phone/editor/EditorSheetFrame';
import { pairName } from '../exchangeRatesModel';
import { useAddRate } from '../useExchangeRates';

const NOTE = PHONE_FIELD_TEXT.note;

/**
 * Type a rate for a day with none, on a phone (ADR-0114 D9, D10): the desktop dialog's words, rules and
 * write over the same hook (`useAddRate`), as a full-height editor sheet. The pair is fixed (mono); the
 * Date is a 48px native date field that stops at today (the server's day, UTC); the Rate reads
 * "1 EUR = … USD". The day is looked up as it is picked and the hint under it says what it found: no rate
 * stored, or (in danger, with the field's border) the rate already there, which turns Save off, as does a
 * day that has not begun yet. A stored rate is never changed or replaced, so the sheet only adds. A saved
 * rate is marked Manual; the rate is sent as typed, which no currency's places round.
 *
 * It holds a draft, so a tap on the backdrop does nothing; Close, Escape and Back close it, and refuse
 * while the save is in flight. A save that lands closes it (`useAddRate`'s `onDone`).
 */
export function AddRateSheet({ ledgerId, pair, onClose }: {
    ledgerId: string;
    pair: FxPair;
    onClose: () => void;
}) {
    const dateId = useId();
    const rateId = useId();
    const hintId = useId();
    const {
        date, setDate, rateText, setRateText, today, taken, inFuture, hint, unavailable, addMutation,
        submit, refusal,
    } = useAddRate(ledgerId, pair, onClose);
    const saving = addMutation.isPending;

    return (
        <EditorSheetFrame
            title="Add rate"
            pending={saving}
            onClose={onClose}
            bodySections={(
                <div className="flex flex-col gap-4 pt-3">
                    <div className="flex flex-col gap-1.5">
                        <p className={cn(FIELD_LABEL_CLASS, PHONE_FIELD_TEXT.label)}>Pair</p>
                        <p className="font-mono text-[0.9375rem] font-medium">{pairName(pair)}</p>
                    </div>

                    <div className="flex flex-col gap-1.5">
                        <FieldLabel htmlFor={dateId}>Date *</FieldLabel>
                        <Input
                            id={dateId}
                            type="date"
                            required
                            max={today}
                            value={date}
                            aria-invalid={taken !== null || inFuture ? true : undefined}
                            aria-describedby={hintId}
                            onChange={(e) => setDate(e.target.value)}
                            // The day and rate being saved hold until the save answers (ADR-0023 §L), so
                            // the hint keeps describing that day.
                            pending={saving}
                        />
                        {hint.kind === 'taken' && taken !== null ? (
                            <p id={hintId} role="alert" className={cn('text-state-danger', NOTE)}>
                                {formatLedgerDateLong(date)} already has a rate:{' '}
                                {formatFxRate(taken.rate, pair.fromCurrency, pair.toCurrency)}, from{' '}
                                {taken.source === 'manual' ? 'an entry by hand' : 'Frankfurter'}. A stored
                                rate is never changed or replaced, so pick a day with no rate.
                            </p>
                        ) : hint.kind === 'future' ? (
                            <p id={hintId} role="alert" className={cn('text-state-danger', NOTE)}>
                                {formatLedgerDateLong(date)} has not begun yet in UTC, the server&apos;s
                                day. A rate can be entered only for today or an earlier day.
                            </p>
                        ) : hint.kind === 'free' ? (
                            <p id={hintId} className={cn('text-text-subtle', NOTE)}>
                                No rate is stored for {formatLedgerDateLong(date)}.
                            </p>
                        ) : (
                            <p id={hintId} className={cn('text-text-subtle', NOTE)}>
                                A day with no stored rate, up to today (UTC).
                            </p>
                        )}
                    </div>

                    <div className="flex flex-col gap-1.5">
                        <FieldLabel htmlFor={rateId}>Rate *</FieldLabel>
                        <span className="flex items-center gap-2">
                            <span className="whitespace-nowrap font-mono text-base text-text-muted">1 {pair.fromCurrency} =</span>
                            <Input
                                id={rateId}
                                type="number"
                                inputMode="decimal"
                                step="any"
                                min="0"
                                required
                                value={rateText}
                                onChange={(e) => setRateText(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                        e.preventDefault();
                                        submit();
                                    }
                                }}
                                pending={saving}
                                className="min-w-0 flex-1"
                            />
                            <span className="font-mono text-base text-text-muted">{pair.toCurrency}</span>
                        </span>
                    </div>

                    <p className={cn('text-text-subtle', NOTE)}>
                        Saved as Manual. Once saved, a rate is never changed, and a later fetch
                        leaves this day alone, so check the figure first.
                    </p>
                    {refusal !== null ? (
                        <p role="alert" className={cn('text-state-danger', NOTE)}>{refusal}</p>
                    ) : null}
                </div>
            )}
            footer={(
                <ActionFooter
                    layout="stacked"
                    cancel={{ label: 'Cancel', onClick: onClose, pending: saving }}
                    confirm={{
                        label: 'Save',
                        onClick: submit,
                        disabled: unavailable,
                        pending: saving,
                        pendingLabel: 'Saving…',
                    }}
                />
            )}
        />
    );
}
