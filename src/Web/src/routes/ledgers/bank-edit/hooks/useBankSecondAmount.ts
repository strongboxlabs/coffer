import { useCallback } from 'react';

import {
    secondAmountDisplay,
    secondAmountMagnitude,
    type SecondAmountSide,
} from '@/lib/secondAmount';
import { useSecondAmount } from '@/lib/useSecondAmount';

import type { PostingDraft } from '../postingDraft';

export interface SecondAmountProps {
    ledgerId: string;
    posting: PostingDraft;
    side: SecondAmountSide;
    /** Amount's currency, the source posting's. */
    currency: string;
    /** The entry's date, `yyyy-MM-dd`. */
    date: string;
    pending: boolean;
    onPatch: (fields: Partial<PostingDraft>) => void;
}

/**
 * The bank editor's second amount behaviour, apart from its look: the rate line, the text
 * the field shows (the figure with the minus the money it sent carries), what typing it
 * writes and its colour. The desktop's two renderings (`fields/SecondAmountField.tsx`) draw
 * it, and so does the phone's. Mounted only while the posting has a second amount, so its
 * derived-rate request, and the prefill that follows Amount and the date, live exactly as
 * long as the component that calls it does: a caller that is not mounted (a split line's
 * closed sheet) prefills nothing, which is why the phone mounts a renderless caller beside
 * each line.
 */
export function useBankSecondAmount({ ledgerId, posting, side, currency, date, onPatch }: SecondAmountProps) {
    const amount = posting.amount.trim().length === 0 ? null : Number(posting.amount);
    const onPrefill = useCallback((otherAmount: string) => onPatch({ otherAmount }), [onPatch]);
    const line = useSecondAmount({
        ledgerId,
        fromCurrency: currency,
        toCurrency: side.currency,
        date,
        amount: amount !== null && Number.isFinite(amount) ? amount : null,
        value: posting.otherAmount ?? '',
        fixed: posting.otherFixed === true,
        onPrefill,
    });
    const display = secondAmountDisplay(posting.otherAmount ?? '', side.direction);
    // A typed minus is ignored: the sign follows from Amount (ADR-0114 D13). Typing fixes
    // the figure, so it no longer follows Amount and the date.
    const onValueChange = (text: string) =>
        onPatch({ otherAmount: secondAmountMagnitude(text), otherFixed: true });
    const tone = display.startsWith('-') ? 'text-state-danger' : 'text-text';
    return { line, display, onValueChange, tone };
}
