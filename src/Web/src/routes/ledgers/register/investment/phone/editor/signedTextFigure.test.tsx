import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { LARGE_FRACTIONAL, TYPICAL, type BoundaryPosition, type ShapeCurrency, SHAPE_CURRENCIES } from '@/lib/boundaryTestFixtures';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { secondAmountCaption } from '@/lib/secondAmount';

import { amountDirection } from '../../../../bank-edit/signedAmount';
import { SignKey } from './SignKey';
import { signedTextFigure, type SignedTextPosting } from './useSignedFigure';

/**
 * ADR-0134 D5 for a figure held as text: the sign key owns the sign, a blank Amount starts
 * negative, the key keeps the sign last chosen until a figure is typed, and the second amount's
 * caption reads the key and not the text. A bank posting's Amount is that text; every figure
 * here is synthetic.
 */

const posting = (amount: string, blankPositive?: boolean): SignedTextPosting =>
    (blankPositive === undefined ? { amount } : { amount, blankPositive }) as SignedTextPosting;

/** The adapter driven by hand: what it writes back for a press or a keystroke. */
function drive(start: SignedTextPosting) {
    let state = start;
    const apply = (patch: Partial<SignedTextPosting>) => { state = { ...state, ...patch } as SignedTextPosting; };
    return {
        get state() { return state; },
        type: (typed: string) => { signedTextFigure(state, apply).onType(typed); },
        flip: () => { signedTextFigure(state, apply).flip(); },
        read: () => signedTextFigure(state, apply),
    };
}

/** One position's size as the text a currency would hold it at: the float product, at its places. */
const sizeText = (p: BoundaryPosition, currency: ShapeCurrency) =>
    (Number(p.quantity) * Number(p.buyPrice)).toFixed(SHAPE_CURRENCIES[currency]);

const MATRIX: ReadonlyArray<[string, ShapeCurrency, BoundaryPosition]> = (
    [TYPICAL, LARGE_FRACTIONAL] as const
).flatMap((p) => (['JPY', 'USD', 'KWD'] as const).map((c): [string, ShapeCurrency, BoundaryPosition] => [p.name, c, p]));

describe('the key over a figure held as text', () => {
    it('starts a blank Amount negative, with nothing to show in the box', () => {
        const f = drive(posting('')).read();

        expect(f.negative).toBe(true);
        expect(f.magnitude).toBe('');
        expect(f.red).toBe(false);
    });

    it('writes a typed figure with the key\'s sign: negative until the key is flipped', () => {
        const d = drive(posting(''));

        d.type('5');

        expect(d.state.amount).toBe('-5');
        expect(d.read().red).toBe(true);
        expect(d.read().magnitude).toBe('5');
    });

    it('ADR-0134 D5: flip a blank Amount, type 5, and the text is positive and the caption says Sent', () => {
        const d = drive(posting(''));

        d.flip();
        expect(d.read().negative).toBe(false);
        expect(d.state.amount).toBe('');
        // The caption already follows the key, before anything is typed.
        expect(secondAmountCaption(amountDirection(d.state))).toBe('Sent');

        d.type('5');

        expect(d.state.amount).toBe('5');
        expect(d.read().red).toBe(false);
        expect(secondAmountCaption(amountDirection(d.state))).toBe('Sent');
    });

    it('keeps the sign last chosen when the figure is cleared again', () => {
        const d = drive(posting(''));
        d.flip();
        d.type('5');

        d.type('');

        expect(d.state.amount).toBe('');
        expect(d.read().negative).toBe(false);
        expect(secondAmountCaption(amountDirection(d.state))).toBe('Sent');
    });

    it('ignores a minus that is typed: the key owns the sign', () => {
        const d = drive(posting('5'));

        d.type('-5');
        expect(d.state.amount).toBe('5');

        const e = drive(posting('-5'));
        e.type('--7');
        expect(e.state.amount).toBe('-7');
    });

    it('flips a figure by rewriting its text with the other sign, and flips back to the same text', () => {
        const d = drive(posting('-12.5'));

        d.flip();
        expect(d.state.amount).toBe('12.5');
        expect(d.read().negative).toBe(false);

        d.flip();
        expect(d.state.amount).toBe('-12.5');
        expect(d.read().negative).toBe(true);
    });

    it('treats a zero as blank: no red, the key keeps its sign, and "-0" is neither', () => {
        for (const zero of ['0', '0.00', '-0']) {
            const f = drive(posting(zero, true)).read();
            expect(f.red, zero).toBe(false);
            expect(f.negative, zero).toBe(false);
        }
        const d = drive(posting('-0'));
        d.flip();
        expect(d.state.amount).toBe('0');
    });

    it.each(MATRIX)('keeps a figure\'s digits exactly when it flips and types: %s in %s', (_name, currency, position) => {
        const size = sizeText(position, currency);
        const d = drive(posting(`-${size}`));

        d.flip();
        expect(d.state.amount).toBe(size);
        d.flip();
        expect(d.state.amount).toBe(`-${size}`);

        const blank = drive(posting(''));
        blank.type(size);
        expect(blank.state.amount).toBe(`-${size}`);
        blank.flip();
        expect(blank.state.amount).toBe(size);
    });

    it('does not round a stored figure finer than its currency: a flip is a sign change and nothing else', () => {
        // A float sum's noise and a figure finer than the currency's places, as production holds them.
        for (const stored of ['0.30000000000000004', '12.345', '1234.5', '1.2345']) {
            const d = drive(posting(`-${stored}`));
            d.flip();
            expect(d.state.amount).toBe(stored);
        }
    });
});

/** The key and the box over one posting, with its state printed so a test reads what was written. */
function Harness({ initial, pending = false }: { initial: SignedTextPosting; pending?: boolean }) {
    const [p, setP] = useState(initial);
    const f = signedTextFigure(p, (patch) => setP((cur) => ({ ...cur, ...patch })));
    return (
        <>
            <div style={{ display: 'flex' }}>
                <SignKey label="Amount" negative={f.negative} onFlip={f.flip} pending={pending} invalid={false} />
                <MoneyInput
                    aria-label="Amount"
                    currency="USD"
                    value={f.magnitude}
                    pending={pending}
                    onValueChange={f.onType}
                    className={f.red ? 'text-state-danger' : 'text-text'}
                />
            </div>
            <output aria-label="body">{JSON.stringify(p)}</output>
            <output aria-label="caption">{secondAmountCaption(amountDirection(p))}</output>
        </>
    );
}

const body = () => JSON.parse(screen.getByLabelText('body').textContent!) as SignedTextPosting;
const key = (sign: 'negative' | 'positive') => screen.getByRole('button', { name: `Amount sign: ${sign}` });

describe('the key and the box on screen', () => {
    it('ADR-0134 D5: a blank Amount shows the key on negative; flipped it shows positive; 5 is typed and body and caption agree', async () => {
        render(<Harness initial={posting('')} />);

        expect(key('negative')).toHaveTextContent('−');
        await userEvent.click(key('negative'));
        expect(key('positive')).toHaveTextContent('+');
        await userEvent.type(screen.getByLabelText('Amount', { selector: 'input' }), '5');

        expect(body().amount).toBe('5');
        expect(screen.getByLabelText('caption')).toHaveTextContent('Sent');
        expect(key('positive')).toBeInTheDocument();
        expect(screen.getByLabelText('Amount', { selector: 'input' })).toHaveClass('text-text');
    });

    it('draws a negative figure red, with the box holding its size alone', async () => {
        render(<Harness initial={posting('')} />);

        await userEvent.type(screen.getByLabelText('Amount', { selector: 'input' }), '123.45');

        expect(body().amount).toBe('-123.45');
        expect((screen.getByLabelText('Amount', { selector: 'input' }) as HTMLInputElement).value).toBe('123.45');
        expect(screen.getByLabelText('Amount', { selector: 'input' })).toHaveClass('text-state-danger');
        expect(screen.getByLabelText('caption')).toHaveTextContent('Received');
    });

    it('refuses the key and the box while a request is in flight', async () => {
        render(<Harness initial={posting('-5')} pending />);

        await userEvent.click(key('negative'));
        await userEvent.type(screen.getByLabelText('Amount', { selector: 'input' }), '9');

        expect(body().amount).toBe('-5');
        expect(key('negative')).toHaveAttribute('aria-disabled', 'true');
    });

    it('names the key for the field it belongs to', () => {
        const onFlip = vi.fn();
        render(<SignKey label="Split line 2 amount" negative={false} onFlip={onFlip} pending={false} invalid />);

        expect(screen.getByRole('button', { name: 'Split line 2 amount sign: positive' })).toHaveClass('border-state-danger');
    });
});
