import type { SecondAmountDirection } from '@/lib/secondAmount';

import type { PostingDraft } from './postingDraft';

/**
 * A bank Amount's sign, for a screen whose box holds the figure's size and a key holds
 * its sign (the phone, ADR-0134 D5). Pure, like the rest of the folder's root.
 *
 * The draft's `amount` is still the one signed text the desktop types and the save
 * parses: a leading minus is money out, no sign money in. This module is how the key reads and
 * writes it, and where the sign lives while there is no figure to carry it.
 *
 * AN EMPTY AMOUNT STARTS NEGATIVE (money out), as `bankDirection('')` reads one and as the
 * desktop's blank field has always behaved. Until a figure is typed the key's sign is the
 * posting's `blankPositive` (absent = negative): flipping the key on a blank field, then
 * typing 5, gives "5", and a field cleared again keeps the sign last chosen. A zero
 * counts as blank for this ("-0" included): it has no sign of its own to show, so the key
 * keeps the chosen one, and "-0" is neither red nor a sign the save would send.
 *
 * ONE READING OF THE SIGN, three consumers: the key, the second amount's caption
 * (Received when Amount is negative, Sent when it is positive: `secondAmountSide` reads
 * `amountDirection`) and the figure's colour. Reading the caption from the text alone
 * left it saying Received under a key flipped to positive and a blank Amount.
 *
 * A flip rewrites the text, so a stored figure finer than its currency's places is rounded
 * at them on save, as it is for any change to the text (ADR-0114 D15).
 */

/** The sign the figure's own text carries; 'none' for blank, unparseable or zero. */
export type TextSign = 'negative' | 'positive' | 'none';

type SignedPosting = Pick<PostingDraft, 'amount' | 'blankPositive'>;

export function amountTextSign(text: string): TextSign {
    if (text.trim().length === 0) return 'none';
    const n = Number(text);
    if (!Number.isFinite(n) || n === 0) return 'none';
    return n < 0 ? 'negative' : 'positive';
}

/** The size of the figure: the text with every minus dropped, which the box shows. */
export function amountMagnitudeText(text: string): string {
    return text.replace(/-/g, '');
}

/** True when the key reads negative: a figure's own sign, else the sign the blank takes. */
export function postingNegative(p: SignedPosting): boolean {
    const sign = amountTextSign(p.amount);
    return sign === 'none' ? p.blankPositive !== true : sign === 'negative';
}

/** True when the figure is drawn red: a negative figure that is there, never a blank or zero. */
export function amountIsRed(text: string): boolean {
    return amountTextSign(text) === 'negative';
}

/**
 * Which way the money moves for the other account: it arrives (received) when Amount is
 * negative, since the money left the source, and is sent when Amount is positive.
 */
export function amountDirection(p: SignedPosting): SecondAmountDirection {
    return postingNegative(p) ? 'received' : 'sent';
}

/**
 * What typing into the box writes. A typed minus is ignored, the key owns the sign. A figure
 * with a size takes the key's sign; a blank or zero is written as typed, with the sign the
 * key shows kept for later.
 */
export function typedAmountPatch(p: SignedPosting, typed: string): Pick<PostingDraft, 'amount' | 'blankPositive'> {
    const negative = postingNegative(p);
    const magnitude = amountMagnitudeText(typed);
    const sized = amountTextSign(magnitude) !== 'none';
    return {
        amount: negative && sized ? `-${magnitude}` : magnitude,
        blankPositive: !negative,
    };
}

/**
 * What pressing the key writes: a figure's text is rewritten with the other sign; a blank
 * or zero keeps its text (a zero loses a stray minus) and the key's sign is what changes.
 */
export function flippedSignPatch(p: SignedPosting): Pick<PostingDraft, 'amount' | 'blankPositive'> {
    const negative = postingNegative(p);
    const magnitude = amountMagnitudeText(p.amount);
    if (amountTextSign(p.amount) === 'none') return { amount: magnitude, blankPositive: negative };
    return { amount: negative ? magnitude : `-${magnitude}`, blankPositive: negative };
}

/**
 * The sign a line added by Add split opens with: the first line's, so a split of money in
 * does not open each new line on the negative key. Nothing to carry without a first line.
 */
export function newLineSignPatch(first: SignedPosting | undefined): Partial<Pick<PostingDraft, 'blankPositive'>> {
    return first === undefined ? {} : { blankPositive: !postingNegative(first) };
}
