import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { DemoRow } from './demoBuild';
import { DemoBuildRow } from './DemoBuildRow';

/**
 * One Demo build row (ADR-0115 D9) and the size of its Try again (ADR-0135, the hub): the desktop's
 * 36px button unless a phone asks for the 48px touch size. Every name is synthetic.
 */

afterEach(cleanup);

const FAILED: DemoRow = { kind: 'failed', key: 'k1', name: 'Demo 2', message: 'The build did not finish.' };
const PREPARING: DemoRow = {
    kind: 'preparing', key: 'k2', name: 'Demo 3', stepNumber: 2, total: 5, stepLabel: 'Adding accounts',
};

const drawRow = (row: DemoRow, size?: 'sm' | 'touch', onRetry = () => {}) => render(
    <ul><DemoBuildRow row={row} onRetry={onRetry} retryPending={false} size={size} /></ul>,
);

describe('Try again', () => {
    it('is the desktop 36px button when no size is given', () => {
        drawRow(FAILED);
        expect(screen.getByRole('button', { name: 'Try again' })).toHaveClass('h-control-36px');
    });

    it('is the 36px button for the small size named outright', () => {
        drawRow(FAILED, 'sm');
        expect(screen.getByRole('button', { name: 'Try again' })).toHaveClass('h-control-36px');
    });

    it('is a 48px button for the touch size', () => {
        drawRow(FAILED, 'touch');
        const button = screen.getByRole('button', { name: 'Try again' });
        expect(button).toHaveClass('h-control-48px');
        expect(button).not.toHaveClass('h-control-36px');
    });

    it('asks to retry on either size', async () => {
        const onRetry = vi.fn();
        drawRow(FAILED, 'touch', onRetry);
        await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
        expect(onRetry).toHaveBeenCalledTimes(1);
    });

    it('says the reason beside it, as before', () => {
        drawRow({ ...FAILED, kind: 'interrupted' }, 'touch');
        expect(screen.getByRole('alert')).toHaveTextContent('The build did not finish.');
    });
});

describe('a preparing row', () => {
    it('has no button to size, and prints the step', () => {
        drawRow(PREPARING, 'touch');
        expect(screen.queryByRole('button')).toBeNull();
        expect(screen.getByRole('status')).toHaveTextContent('Adding accounts');
    });
});

describe('the row\'s text sizes (ADR-0135, the hub)', () => {
    it('sets a touch row\'s name at 16px and its step line at 13px', () => {
        drawRow(PREPARING, 'touch');
        expect(screen.getByText('Demo 3')).toHaveClass('text-base', 'text-text-muted');
        expect(screen.getByRole('status').querySelector('p')).toHaveClass('text-[0.8125rem]');
    });

    it('sets a touch row\'s failure line at 13px', () => {
        drawRow(FAILED, 'touch');
        expect(screen.getByRole('alert')).toHaveClass('text-[0.8125rem]');
        expect(screen.getByRole('alert')).not.toHaveClass('text-sm');
    });

    it('keeps the desktop row\'s text-sm name, step line and failure line', () => {
        const { unmount } = drawRow(PREPARING);
        expect(screen.getByText('Demo 3')).toHaveClass('text-sm');
        expect(screen.getByRole('status').querySelector('p')).toHaveClass('text-sm');
        unmount();
        drawRow(FAILED);
        expect(screen.getByText('Demo 2')).toHaveClass('text-sm');
        expect(screen.getByRole('alert')).toHaveClass('text-sm');
    });

    it.each([['sm' as const], ['touch' as const]])(
        'holds the warning triangle at its size when the failure wraps, on the %s layout',
        (size) => {
            drawRow(FAILED, size);
            // A flex item shrinks with the line it sits beside; a long message squeezed the triangle narrower than its box.
            expect(screen.getByRole('alert').querySelector('svg')).toHaveClass('size-icon-lg', 'flex-none');
        },
    );
});
