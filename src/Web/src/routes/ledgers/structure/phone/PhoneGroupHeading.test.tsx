import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { StructureGroupHeading } from '../StructureGroupHeading';
import { PhoneGroupHeading } from './PhoneGroupHeading';

// The heading over a group of cards (ADR-0135, the phone Structure page): the desktop's label and (count) at a phone's size.

describe('PhoneGroupHeading', () => {
    it('says the label and the count as the desktop heading does', () => {
        const { unmount } = render(<StructureGroupHeading label="Banking" count={3} />);
        const desktop = screen.getByRole('heading', { level: 3 }).textContent;
        unmount();
        render(<PhoneGroupHeading label="Banking" count={3} />);

        expect(screen.getByRole('heading', { level: 3 }).textContent).toBe(desktop);
        expect(desktop).toBe('Banking(3)');
    });

    it('is 44px tall, and a plain heading with no button when it cannot be folded', () => {
        render(<PhoneGroupHeading label="Banking" count={3} />);

        expect(screen.queryByRole('button')).toBeNull();
        expect(screen.getByRole('heading', { level: 3 }).parentElement!.className).toContain('min-h-control-44px');
    });

    it('draws a total outside the toggle, when given one', () => {
        render(<PhoneGroupHeading label="Income" count={2} total="$12.34" disclosure={{ expanded: true, onToggle: () => {}, controls: 'x' }} />);

        const toggle = screen.getByRole('button', { name: /Income/ });
        expect(toggle).not.toHaveTextContent('$12.34');
        expect(screen.getByText('$12.34')).toBeInTheDocument();
    });

    it('draws no total by default', () => {
        render(<PhoneGroupHeading label="Banking" count={3} />);

        expect(screen.getByRole('heading', { level: 3 }).parentElement!.children).toHaveLength(1);
    });

    it('folds through a 44px toggle that names what it controls, and holds when disabled', async () => {
        const onToggle = vi.fn();
        const { rerender } = render(
            <PhoneGroupHeading label="Income" count={2} disclosure={{ expanded: true, onToggle, controls: 'income-rows' }} />,
        );
        const toggle = screen.getByRole('button', { name: /Income/ });

        expect(toggle).toHaveAttribute('aria-expanded', 'true');
        expect(toggle).toHaveAttribute('aria-controls', 'income-rows');
        expect(toggle.className).toContain('min-h-control-44px');
        await userEvent.click(toggle);
        expect(onToggle).toHaveBeenCalledTimes(1);
        rerender(
            <PhoneGroupHeading label="Income" count={2}
                disclosure={{ expanded: false, onToggle, controls: 'income-rows', disabled: true }} />,
        );
        expect(screen.getByRole('button', { name: /Income/ })).toBeDisabled();
        expect(screen.getByRole('button', { name: /Income/ })).toHaveAttribute('aria-expanded', 'false');
    });
});
