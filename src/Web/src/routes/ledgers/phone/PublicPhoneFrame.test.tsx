import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';

import { Input } from '@/components/ui/Input';

import { PublicPhoneFrame } from './PublicPhoneFrame';
import { usePublicPhone } from './usePublicPhone';

// The frame of a page with no account on a phone (ADR-0135): the brand mark under the top inset,
// the desktop's card at the top with 16px margins, the fields at 48px, and nothing of the signed-in
// shell. Every label is synthetic.

function Phone() {
    return <p data-testid="inside">{usePublicPhone() ? 'phone' : 'not phone'}</p>;
}

describe('PublicPhoneFrame', () => {
    it('draws the brand mark and "Coffer" over the card, in a main landmark under the top inset', () => {
        render(<PublicPhoneFrame><h1>Sign in</h1></PublicPhoneFrame>);

        const main = screen.getByRole('main');
        expect(main).toHaveClass('pt-safe');
        expect(within(main).getByText('Coffer')).toBeInTheDocument();
        const heading = within(main).getByRole('heading', { name: 'Sign in' });
        // The brand comes first, then the card that holds the heading.
        expect(main.textContent?.indexOf('Coffer')).toBeLessThan(main.textContent?.indexOf('Sign in') ?? -1);
        expect(heading.closest('.border')).not.toBeNull();
    });

    it('starts the card at the top with 16px margins, and does not centre it', () => {
        render(<PublicPhoneFrame><h1>Sign in</h1></PublicPhoneFrame>);

        const main = screen.getByRole('main');
        const margins = main.firstElementChild!;
        expect(margins).toHaveClass('px-4', 'pt-8');
        expect(main.className).not.toMatch(/justify-center|items-center/);
    });

    it('draws a field at 48px with 16px text, so a phone does not zoom on focus', () => {
        render(<PublicPhoneFrame><Input aria-label="Username" /></PublicPhoneFrame>);

        const field = screen.getByLabelText('Username');
        expect(field).toHaveClass('h-control-48px', 'text-base');
        expect(field).not.toHaveClass('h-control-40px');
    });

    it('says it is a phone frame to what it holds, and not to anything outside', () => {
        render(
            <>
                <Phone />
                <PublicPhoneFrame><Phone /></PublicPhoneFrame>
            </>,
        );

        const [outside, inside] = screen.getAllByTestId('inside');
        expect(outside).toHaveTextContent('not phone');
        expect(inside).toHaveTextContent('phone');
        expect(inside).not.toHaveTextContent('not phone');
    });

    it('draws no Menu, no navigation and no ledger: there is none to go to', () => {
        render(<PublicPhoneFrame><h1>Sign in</h1></PublicPhoneFrame>);

        expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
        expect(screen.queryByRole('navigation')).toBeNull();
        expect(screen.queryByRole('banner')).toBeNull();
    });

    it('spaces the card\'s body as the forms do unless told otherwise', () => {
        const { rerender } = render(<PublicPhoneFrame><h1>Sign in</h1></PublicPhoneFrame>);
        expect(screen.getByRole('heading', { name: 'Sign in' }).parentElement).toHaveClass('space-y-5');

        rerender(<PublicPhoneFrame bodyClassName="space-y-6"><h1>Sign in</h1></PublicPhoneFrame>);
        expect(screen.getByRole('heading', { name: 'Sign in' }).parentElement).toHaveClass('space-y-6');
        expect(screen.getByRole('heading', { name: 'Sign in' }).parentElement).not.toHaveClass('space-y-5');
    });

    it('draws a div instead of a main inside a shell that has its own', () => {
        render(
            <main aria-label="Shell">
                <PublicPhoneFrame element="div"><h1>Connect Client A to Coffer?</h1></PublicPhoneFrame>
            </main>,
        );

        expect(screen.getByRole('heading', { name: 'Connect Client A to Coffer?' })).toBeInTheDocument();
        expect(screen.getAllByRole('main')).toHaveLength(1);
    });
});
