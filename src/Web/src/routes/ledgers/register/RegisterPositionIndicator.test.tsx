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

    it('places the marker at the window\'s share of the whole, and keeps a sliver visible', () => {
        const { rerender } = render(
            <RegisterPositionIndicator position={{ first: 251, last: 500, total: 1_000 }} />,
        );
        const thumb = () => screen.getByTestId('register-position-marker').lastElementChild as HTMLElement;
        expect(thumb().style.top).toBe('25%');
        expect(thumb().style.height).toBe('25%');

        rerender(<RegisterPositionIndicator position={{ first: 5_001, last: 5_100, total: 100_000 }} />);
        expect(thumb().style.top).toBe('5%');
        // 0.1% of the whole is below the sliver floor.
        expect(thumb().style.height).toBe('1.5%');
    });

    it('is not a pointer target and claims no row index', () => {
        render(<RegisterPositionIndicator position={{ first: 1, last: 50, total: 50 }} />);
        expect(screen.getByTestId('register-position-readout').className).toContain('pointer-events-none');
        expect(screen.getByTestId('register-position-marker')).toHaveAttribute('aria-hidden', 'true');
        expect(screen.queryByRole('scrollbar')).not.toBeInTheDocument();
    });
});
