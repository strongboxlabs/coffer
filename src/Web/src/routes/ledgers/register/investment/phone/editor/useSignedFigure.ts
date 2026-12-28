import { useState } from 'react';

import {
    amountIsRed,
    amountMagnitudeText,
    flippedSignPatch,
    postingNegative,
    typedAmountPatch,
} from '../../../../bank-edit/signedAmount';
import type { PostingDraft } from '../../../../bank-edit/postingDraft';

/**
 * The sign of a figure typed on a phone. The decimal keypad has no minus, so a figure that
 * has a sign carries a key at the left edge of its box (SignKey) that shows it and flips it,
 * and the input holds the figure's size alone. The draft holds the signed number; this is how
 * it is read and written.
 *
 * An empty figure has no sign to read, so the key keeps the one the figure takes when it is
 * typed: the action's rule (a sale's shares are negative), or the last the user chose,
 * until `resetKey` changes (another action). Once there is a figure its own sign is the
 * key's.
 */
export function useSignedFigure({
    value, onChange, defaultNegative, resetKey,
}: {
    value: number | null;
    onChange: (next: number | null) => void;
    /** The sign an empty figure takes: the action's rule. */
    defaultNegative: boolean;
    /** The sign chosen for an empty figure is forgotten when this changes. */
    resetKey: string;
}) {
    const [chosen, setChosen] = useState<{ key: string; negative: boolean } | null>(null);
    const whenEmpty = chosen !== null && chosen.key === resetKey ? chosen.negative : defaultNegative;
    // -0 is a zero the user gave a minus: it still reads as negative.
    const negative = value === null ? whenEmpty : value < 0 || Object.is(value, -0);
    return {
        negative,
        /** What the input shows: the figure's size, without its sign. */
        magnitude: value === null ? null : Math.abs(value),
        /** The input's change: a typed minus is ignored, the key owns the sign. */
        onType: (typed: number | null) => {
            if (typed === null) {
                setChosen({ key: resetKey, negative });
                onChange(null);
            } else {
                onChange(negative ? -Math.abs(typed) : Math.abs(typed));
            }
        },
        flip: () => {
            if (value === null) setChosen({ key: resetKey, negative: !negative });
            else onChange(negative ? Math.abs(value) : -value);
        },
    };
}

/** The part of a bank posting the sign key reads and writes. */
export type SignedTextPosting = Pick<PostingDraft, 'amount' | 'blankPositive'>;

/** What typing or flipping writes back to the posting. */
export type SignedTextPatch = Pick<PostingDraft, 'amount' | 'blankPositive'>;

/**
 * The same key for a figure held as TEXT, a bank posting's Amount (ADR-0134 D5). The draft's
 * `amount` is the one signed text the desktop types and the save parses, so the box shows its
 * size alone and the key owns the sign: this reads and writes it through
 * `bank-edit/signedAmount.ts`, which says how, and which holds the rules:
 *
 *  - an empty Amount starts NEGATIVE (money out), as `bankDirection('')` reads it;
 *  - while the field has no figure the key keeps the sign last chosen, in the posting's own
 *    `blankPositive` (the model's, not this component's: a sheet unmounts, a line sheet closes,
 *    and the sign must survive both, and a line added by Add split takes line 1's);
 *  - a typed minus is ignored; a zero, "-0" included, has no sign of its own.
 *
 * Pure: no state of its own (that is the difference from `useSignedFigure`, whose figure is a
 * number the draft cannot give a blank's sign to), so it is called in a render with the posting
 * and the model's setter. A caller that needs the sign of a figure the second amount's caption
 * follows reads `postingNegative` itself: the caption and the key read one function.
 */
export function signedTextFigure(
    posting: SignedTextPosting,
    onPatch: (patch: SignedTextPatch) => void,
) {
    return {
        /** The key's sign: the figure's own, else the one a blank keeps. */
        negative: postingNegative(posting),
        /** What the box shows: the figure's size, without a minus. */
        magnitude: amountMagnitudeText(posting.amount),
        /** True when the figure is drawn red: a negative figure that is there, never a blank or zero. */
        red: amountIsRed(posting.amount),
        /** The box's change: a typed minus is dropped, the key's sign is applied. */
        onType: (typed: string) => { onPatch(typedAmountPatch(posting, typed)); },
        flip: () => { onPatch(flippedSignPatch(posting)); },
    };
}
