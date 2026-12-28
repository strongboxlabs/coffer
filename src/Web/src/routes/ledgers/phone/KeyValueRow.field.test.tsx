import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { KeyValueRow } from './KeyValueRow';

// A fact drawn as a form field's box (ADR-0135, Public pages on a phone): as tall as the 48px inputs around
// it. The list row (no `field`) is pinned by SettingRows.test.tsx. Every label and value is synthetic.

describe('KeyValueRow as a field', () => {
    it('is a bordered, rounded box at least 48px tall with 16px text centred in it', () => {
        render(<KeyValueRow label="Signed in as" field>user-a</KeyValueRow>);

        const row = screen.getByText('Signed in as').parentElement!;
        expect(row).toHaveClass('min-h-control-48px', 'items-center', 'rounded', 'border', 'px-3', 'text-base');
        // No row padding on top of the 48px, and the list row's own text size and rule are gone.
        expect(row).toHaveClass('py-0');
        expect(row).not.toHaveClass('py-2', 'text-sm', 'items-baseline');
        expect(row).toHaveClass('last:border-b');
        expect(row).not.toHaveClass('last:border-b-0');
        // The value is still at the right of the label.
        expect(screen.getByText('user-a').tagName).toBe('DD');
        expect(screen.getByText('user-a')).toHaveClass('text-right');
    });

    it('leaves a list row as it was without it', () => {
        render(<KeyValueRow label="Key id">kek-2</KeyValueRow>);

        const row = screen.getByText('Key id').parentElement!;
        expect(row).toHaveClass('py-2', 'text-sm', 'items-baseline', 'last:border-b-0');
        expect(row).not.toHaveClass('min-h-control-48px', 'rounded', 'px-3');
    });
});
