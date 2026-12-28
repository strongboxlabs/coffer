import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';

import { RegisterPositionIndicator } from './RegisterPositionIndicator';

describe('RegisterPositionIndicator', () => {
    it('renders nothing before a position is known', () => {
        const { container } = render(<RegisterPositionIndicator position={null} />);
        expect(container).toBeEmptyDOMElement();
    });

    it('reads the window as first to last of total, with separators', () => {
        render(<RegisterPositionIndicator position={{ first: 1_001, last: 2_000, total: 38_344 }} />);
        expect(screen.getByTestId('register-position-readout')).toHaveTextContent('1,001 to 2,000 of 38,344');
    });

    it('draws the readout and nothing else, so no second bar sits beside the native scrollbar', () => {
        const { container } = render(
            <RegisterPositionIndicator position={{ first: 251, last: 500, total: 1_000 }} />,
        );
        const readout = screen.getByTestId('register-position-readout');
        expect(readout).toHaveTextContent('251 to 500 of 1,000');
        expect(Array.from(container.children)).toEqual([readout]);
        expect(readout.children).toHaveLength(0);
    });

    it('is not a pointer target and claims no row index', () => {
        render(<RegisterPositionIndicator position={{ first: 1, last: 50, total: 50 }} />);
        expect(screen.getByTestId('register-position-readout').className).toContain('pointer-events-none');
        expect(screen.queryByRole('scrollbar')).not.toBeInTheDocument();
    });
});

describe('RegisterPositionIndicator, phone variant', () => {
    const position = { first: 1, last: 50, total: 214 };

    it('puts the readout at the bottom left, in the phone\'s smallest text, and keeps the desktop\'s corner otherwise', () => {
        const { rerender } = render(<RegisterPositionIndicator position={position} variant="phone" />);
        const readout = () => screen.getByTestId('register-position-readout');
        expect(readout()).toHaveClass('bottom-3', 'left-4', 'text-[0.8125rem]');
        expect(readout()).not.toHaveClass('right-3');
        expect(readout()).toHaveTextContent('1 to 50 of 214');

        rerender(<RegisterPositionIndicator position={position} />);
        expect(readout()).toHaveClass('bottom-2', 'right-3', 'text-[0.6875rem]');
        expect(readout()).not.toHaveClass('left-4');
    });

    it('draws only the readout, which takes no pointer events', () => {
        const { container } = render(<RegisterPositionIndicator position={position} variant="phone" />);
        const readout = screen.getByTestId('register-position-readout');
        expect(readout).toHaveClass('pointer-events-none');
        expect(Array.from(container.children)).toEqual([readout]);
    });
});
