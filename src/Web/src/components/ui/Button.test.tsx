import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { Button } from './Button';

// Button's sizes are pinned control heights (index.css `--spacing-control-*`).

describe('Button sizes', () => {
    it.each([
        ['xs', 'h-control-28px'],
        ['sm', 'h-control-36px'],
        ['md', 'h-control-40px'],
        ['lg', 'h-control-44px'],
        ['touch', 'h-control-48px'],
    ] as const)('%s is %s tall', (size, height) => {
        render(<Button size={size}>Go</Button>);
        expect(screen.getByRole('button', { name: 'Go' }).className).toContain(height);
    });

    it('is the 40px size unless asked', () => {
        render(<Button>Go</Button>);
        expect(screen.getByRole('button', { name: 'Go' })).toHaveClass('h-control-40px');
    });

    it('keeps the touch size under a caller class that does not set a height', () => {
        render(<Button size="touch" className="w-full">Go</Button>);
        const button = screen.getByRole('button', { name: 'Go' });
        expect(button).toHaveClass('h-control-48px', 'w-full');
    });
});
