import { afterEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { CodeBlock } from './CodeBlock';

// Preformatted text (ADR-0135): mono, scrolling sideways with the fade at the right edge while
// there is more to reach, or wrapping where the desktop wraps. jsdom lays nothing out, so the widths
// are set by hand on the prototype. The text is synthetic.

const TEXT = 'key: value\nlist:\n  - a-very-long-line-that-does-not-fit-the-width-of-a-phone-screen-at-all';

function widths(held: number, shown: number) {
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get: () => held });
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => shown });
}

afterEach(() => {
    // Back to jsdom's own, which lays nothing out and answers 0.
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get: () => 0 });
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 0 });
});

describe('CodeBlock', () => {
    it('keeps its lines in mono, a Tab stop that scrolls sideways, named for a screen reader', () => {
        render(<CodeBlock label="Compose file">{TEXT}</CodeBlock>);

        const block = screen.getByRole('region', { name: 'Compose file' });
        expect(block.tagName).toBe('PRE');
        expect(block).toHaveAttribute('tabindex', '0');
        expect(block).toHaveClass('font-mono', 'overflow-x-auto', 'whitespace-pre');
        expect(block).not.toHaveClass('whitespace-pre-wrap');
        expect(block.textContent).toBe(TEXT);
    });

    it('draws the fade at the right edge while the text is wider than the block', () => {
        widths(900, 300);
        render(<CodeBlock label="Compose file">{TEXT}</CodeBlock>);

        const fade = screen.getByTestId('code-block-fade');
        expect(fade).toHaveAttribute('aria-hidden', 'true');
        expect(fade).toHaveClass('right-0', 'pointer-events-none');
    });

    it('draws no fade when the text fits', () => {
        widths(300, 300);
        render(<CodeBlock label="Compose file">{TEXT}</CodeBlock>);

        expect(screen.getByRole('region', { name: 'Compose file' })).toBeInTheDocument();
        expect(screen.queryByTestId('code-block-fade')).toBeNull();
    });

    it('wraps its lines and offers nothing to scroll or fade when wrap is set, wide as the text is', () => {
        widths(900, 300);
        render(<CodeBlock label="Release notes" wrap>{TEXT}</CodeBlock>);

        const block = screen.getByRole('region', { name: 'Release notes' });
        expect(block).toHaveClass('whitespace-pre-wrap', 'break-words');
        expect(block).not.toHaveClass('overflow-x-auto');
        expect(screen.queryByTestId('code-block-fade')).toBeNull();
    });
});
