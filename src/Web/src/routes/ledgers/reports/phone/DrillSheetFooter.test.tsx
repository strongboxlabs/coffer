import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { renderPage } from '../../phone/pagePiecesTestKit';
import { DrillSheetFooter } from './DrillSheetFooter';

// The foot of a drill sheet (ADR-0135) in its two shapes: one row where no report can say the lines (the
// investment panels' sheets), stacked where one can (the report drills).

const EXPORT = { pending: false, onExport: () => undefined };
const OPEN_AS = {
    ledgerId: 'ledger-a',
    label: 'Open as Transactions report',
    search: { kind: 'transactions' } as never,
};

describe('DrillSheetFooter with no report to open', () => {
    it('is one row: the count at the left, Export CSV at the right, no icon', async () => {
        const onExport = vi.fn();
        await renderPage(<DrillSheetFooter count="Showing all 3" exportCsv={{ pending: false, onExport }} failure={null} />);

        const count = await screen.findByText('Showing all 3');
        const button = screen.getByRole('button', { name: 'Export CSV' });
        const row = count.parentElement as HTMLElement;
        expect(button.parentElement).toBe(row);
        expect(row).toHaveClass('flex', 'items-center', 'justify-between');
        expect(count.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(button).toHaveClass('h-control-48px', 'flex-none');
        expect(button.className).not.toContain('w-full');
        expect(button.querySelector('svg')).toBeNull();
        await userEvent.click(button);
        expect(onExport).toHaveBeenCalledTimes(1);
    });

    it('keeps Load more beside the count and puts Export CSV under it at the right', async () => {
        await renderPage(
            <DrillSheetFooter count="Showing 100 of 412" more={{ pending: false, onLoad: () => undefined }} exportCsv={EXPORT} failure={null} />,
        );

        const count = await screen.findByText('Showing 100 of 412');
        const more = screen.getByRole('button', { name: 'Load more' });
        const exportButton = screen.getByRole('button', { name: 'Export CSV' });
        expect(more.parentElement).toBe(count.parentElement);
        expect(exportButton.parentElement).not.toBe(count.parentElement);
        expect(exportButton.parentElement).toHaveClass('justify-end');
    });

    it('says an export failure above the row', async () => {
        await renderPage(<DrillSheetFooter count="Showing all 3" exportCsv={EXPORT} failure="Could not export these rows." />);

        const alert = await screen.findByRole('alert');
        const count = screen.getByText('Showing all 3');
        expect(alert.compareDocumentPosition(count) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
});

describe('DrillSheetFooter with a report to open', () => {
    it('stacks a full-width Export CSV with its icon over a 14px link at the touch height', async () => {
        await renderPage(<DrillSheetFooter count="Showing all 3" exportCsv={EXPORT} failure={null} openAs={OPEN_AS} />);

        const button = await screen.findByRole('button', { name: 'Export CSV' });
        expect(button.querySelector('svg')).not.toBeNull();
        expect(button).toHaveClass('flex-1');
        const link = screen.getByRole('link', { name: /Open as Transactions report/ });
        expect(link).toHaveClass('h-control-48px', 'w-full', 'text-sm');
        expect(link.className).not.toContain('text-base');
        expect(button.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
});
