import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

import type { ReportSpec } from '@/types/report';

import { RangeSheet } from './RangeSheet';

// The Range sheet's height (ADR-0135): a sheet over the Settings sheet it was opened from. It stops 112px
// short of the top, as the editor's pickers do, so the Settings sheet's header shows above it; its presets
// scroll inside it, its Cancel and Done stay under them.

afterEach(cleanup);

const SPEC: ReportSpec = {
    measure: 'Spending', groupBy: 'Category', bucket: 'Month', dateMode: 'Sliding',
    windowCount: 12, windowUnit: 'Month', windowAlign: true,
};

describe('RangeSheet', () => {
    it('is a picker-height sheet, not a tall one, with its body scrolling and its footer kept', () => {
        render(<RangeSheet spec={SPEC} inception={false} onStage={vi.fn()} onClose={vi.fn()} />);

        const dialog = screen.getByRole('dialog', { name: 'Range' });
        expect(dialog).toHaveClass('max-h-sheet-picker');
        expect(dialog).not.toHaveClass('max-h-sheet-tall');
        // Done is under the presets, which scroll.
        expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Last month' })).toBeInTheDocument();
    });

    it('sets each group, and the custom dates, under a tinted caption band ruled above and below', () => {
        render(<RangeSheet spec={SPEC} inception={false} onStage={vi.fn()} onClose={vi.fn()} />);

        const captions = screen.getAllByRole('heading', { level: 3 });
        expect(captions.map((c) => c.textContent)).toEqual(expect.arrayContaining(['Complete periods', 'Fixed', 'Custom dates']));
        for (const caption of captions) {
            expect(caption).toHaveClass('bg-surface-muted', 'border-y', 'border-border', 'px-4', 'uppercase');
        }
        // The date fields sit under their caption, not beside it.
        expect(screen.getByLabelText('Range from').closest('section')).toContainElement(
            screen.getByRole('heading', { level: 3, name: 'Custom dates' }),
        );
    });
});
