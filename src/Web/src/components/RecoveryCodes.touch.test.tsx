import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { RecoveryCodes } from './RecoveryCodes';

// The recovery codes screen's phone drawing and its two caller-facing options (ADR-0135, once-shown
// sheets): `touch` draws one column on 44px rows, Copy and Download stacked at 48px, no Print and the
// large checkbox; `continueSlot="none"` leaves the Continue button to the caller, who enables its own
// from `onAcknowledgedChange`. The default drawing is pinned by RecoveryCodes.test.tsx, which is not
// edited. Every code is synthetic.

const CODES = ['ABCDE-12345', 'FGHJK-23456', 'LMNPQ-34567'];

describe('RecoveryCodes touch', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it('draws the codes in one column on 44px rows', () => {
        render(<RecoveryCodes codes={CODES} onAcknowledge={() => {}} touch />);

        const list = screen.getByRole('list', { name: 'Recovery codes' });
        const rows = within(list).getAllByRole('listitem');
        expect(rows.map((r) => r.textContent)).toEqual(CODES);
        for (const row of rows) expect(row).toHaveClass('min-h-control-44px');
        // One column at every width: the desktop's two-column break is gone.
        expect(list.className).not.toMatch(/grid-cols-2/);
    });

    it('stacks Copy and Download at 48px, and offers no Print', () => {
        render(<RecoveryCodes codes={CODES} onAcknowledge={() => {}} touch />);

        for (const name of [/copy to clipboard/i, /download \.txt/i]) {
            const button = screen.getByRole('button', { name });
            expect(button).toHaveClass('h-control-48px', 'w-full');
        }
        expect(screen.getByRole('button', { name: /^continue$/i })).toHaveClass('h-control-48px', 'w-full');
        expect(screen.queryByRole('button', { name: /^print$/i })).toBeNull();
    });

    it('sets the warning at the phone\'s 13px note size, and the desktop\'s drawing at text-sm', () => {
        const { unmount } = render(<RecoveryCodes codes={CODES} onAcknowledge={() => {}} touch />);
        const warning = () => screen.getByText(/These codes let you sign in/);
        // Four lines at 13px rather than five at 14px: the codes, buttons and Continue sit as drawn.
        expect(warning()).toHaveClass('text-[0.8125rem]', 'leading-[1.3]');
        expect(warning()).not.toHaveClass('text-sm');
        unmount();

        render(<RecoveryCodes codes={CODES} onAcknowledge={() => {}} />);
        expect(warning()).toHaveClass('text-sm');
        expect(warning()).not.toHaveClass('text-[0.8125rem]');
    });

    it('draws the acknowledgement as the large checkbox on a 44px row', () => {
        render(<RecoveryCodes codes={CODES} onAcknowledge={() => {}} touch />);

        const box = screen.getByRole('checkbox');
        expect(box).toHaveClass('size-icon-lg');
        expect(box.closest('label')).toHaveClass('min-h-control-44px');
    });

    it('copies the codes and says "Copied", as the default drawing does', async () => {
        // userEvent.setup() is what puts a clipboard on the navigator in this environment.
        const user = userEvent.setup();
        const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
        render(<RecoveryCodes codes={CODES} onAcknowledge={() => {}} touch />);

        await user.click(screen.getByRole('button', { name: /copy to clipboard/i }));

        expect(writeText).toHaveBeenCalledWith(CODES.join('\n'));
        expect(await screen.findByRole('button', { name: /^copied$/i })).toBeInTheDocument();
    });

    it('still gates Continue behind the acknowledgement', async () => {
        const onAcknowledge = vi.fn();
        render(<RecoveryCodes codes={CODES} onAcknowledge={onAcknowledge} touch />);

        const next = screen.getByRole('button', { name: /^continue$/i });
        expect(next).toBeDisabled();
        const user = userEvent.setup();
        await user.click(screen.getByRole('checkbox'));
        expect(next).toBeEnabled();
        await user.click(next);

        expect(onAcknowledge).toHaveBeenCalledOnce();
    });

    it('does not draw the phone form by default', () => {
        render(<RecoveryCodes codes={CODES} onAcknowledge={() => {}} />);

        expect(screen.getByRole('button', { name: /^print$/i })).toBeInTheDocument();
        expect(screen.getByRole('list', { name: 'Recovery codes' }).className).toMatch(/sm:grid-cols-2/);
        expect(screen.getByRole('checkbox')).not.toHaveClass('size-icon-lg');
    });
});

describe('RecoveryCodes continueSlot', () => {
    it('draws no Continue button when the caller docks its own', () => {
        render(<RecoveryCodes codes={CODES} onAcknowledge={() => {}} continueSlot="none" />);

        expect(screen.getByRole('checkbox')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /continue/i })).toBeNull();
    });

    it('reports the acknowledgement on every toggle, true then false, and never calls onAcknowledge itself', async () => {
        const onAcknowledge = vi.fn();
        const onAcknowledgedChange = vi.fn();
        render(
            <RecoveryCodes
                codes={CODES}
                onAcknowledge={onAcknowledge}
                continueSlot="none"
                onAcknowledgedChange={onAcknowledgedChange}
            />,
        );

        const user = userEvent.setup();
        await user.click(screen.getByRole('checkbox'));
        await user.click(screen.getByRole('checkbox'));

        expect(onAcknowledgedChange.mock.calls).toEqual([[true], [false]]);
        expect(onAcknowledge).not.toHaveBeenCalled();
    });

    it('reports the acknowledgement with the inline Continue too, and the button still works', async () => {
        const onAcknowledge = vi.fn();
        const onAcknowledgedChange = vi.fn();
        render(<RecoveryCodes codes={CODES} onAcknowledge={onAcknowledge} onAcknowledgedChange={onAcknowledgedChange} />);

        const user = userEvent.setup();
        await user.click(screen.getByRole('checkbox'));
        await user.click(screen.getByRole('button', { name: /^continue$/i }));

        expect(onAcknowledgedChange).toHaveBeenCalledWith(true);
        expect(onAcknowledge).toHaveBeenCalledOnce();
    });
});
