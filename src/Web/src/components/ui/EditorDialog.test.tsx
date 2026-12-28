import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { EditorDialog } from './EditorDialog';

describe('EditorDialog', () => {
    it('is the wide centred card by default', () => {
        render(<EditorDialog ariaLabel="New reminder" title="New reminder" onClose={() => {}}>body</EditorDialog>);

        const dialog = screen.getByRole('dialog', { name: 'New reminder' });
        expect(dialog).toHaveClass('max-w-5xl', 'rounded-lg', '@container/dialog');
        expect(dialog).not.toHaveClass('rounded-t-lg', 'h-full');
        expect(screen.getByText('body').className).not.toContain('overflow-y-auto');
    });

    it('seats as a full-height bottom sheet whose body scrolls under the header', () => {
        render(
            <EditorDialog ariaLabel="New reminder" title="New reminder" placement="sheet" bodyClassName="space-y-4" onClose={() => {}}>
                body
            </EditorDialog>,
        );

        const dialog = screen.getByRole('dialog', { name: 'New reminder' });
        expect(dialog).toHaveClass('rounded-t-lg', 'h-full', 'max-h-sheet-tall', '@container/dialog');
        expect(dialog).not.toHaveClass('max-w-5xl');
        expect(screen.getByText('body')).toHaveClass('min-h-0', 'flex-1', 'overflow-y-auto', 'space-y-4');
    });
});
