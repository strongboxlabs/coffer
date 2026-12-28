import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { RowActionsButton } from '@/components/ui/RowActionsButton';

import { PhoneKebab } from '../home/phone/PhoneWidgetPanel';
import { KebabGlyph } from '../../system/phone/UserParts';

// The row kebab on a phone is the desktop's glyph (ADR-0132 D8): the same three dots at the same size,
// in the same colour, in a larger target. A phone has no heavier or larger dots of its own.

function glyphOf(node: Element): string {
    const svg = node.querySelector('svg')!;
    return `${svg.getAttribute('width')}x${svg.getAttribute('height')} ${svg.getAttribute('viewBox')} ${svg.innerHTML}`;
}

describe('the phone kebab glyph', () => {
    it('is the desktop row-actions button\'s glyph in PhoneKebab and in the whole-card KebabGlyph', () => {
        const { container: desktop } = render(<RowActionsButton label="Actions for A" onOpen={() => {}} />);
        const { container: phone } = render(<PhoneKebab label="Actions for B" onOpen={() => {}} />);
        const { container: card } = render(<KebabGlyph />);

        expect(glyphOf(desktop)).toBe('14x14 0 0 16 16 <circle cx="8" cy="3" r="1.4"></circle><circle cx="8" cy="8" r="1.4"></circle><circle cx="8" cy="13" r="1.4"></circle>');
        expect(glyphOf(phone)).toBe(glyphOf(desktop));
        expect(glyphOf(card)).toBe(glyphOf(desktop));
        // The phone's target is 44px; the glyph in it is not scaled up with it.
        expect(screen.getByRole('button', { name: 'Actions for B' })).toHaveClass('size-control-44px', 'text-text-muted');
    });
});
