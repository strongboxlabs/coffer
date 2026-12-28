import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';

import * as authModule from '@/lib/auth';

import { renderPage } from '../../ledgers/phone/pagePiecesTestKit';
import { RestoreHeading, RestoringNotice } from './RestoreBackupCard';

// The two pieces the phone's Backups page reuses from the Restore card (ADR-0135 D6): the notice that
// takes the card's place while a restore is in flight, and the card's heading with its paragraph. The
// desktop's drawing is the default and must not change; `touch` is the phone's.

afterEach(() => {
    vi.restoreAllMocks();
});

async function failedNotice(touch?: boolean) {
    vi.spyOn(authModule, 'waitForRestoreOutcome').mockResolvedValue({
        outcome: 'failed', error: 'The archive could not be read.', previousDatabase: null,
    } as never);
    await renderPage(<RestoringNotice attemptId="attempt-1" onBack={() => {}} touch={touch} />);
    return screen.findByRole('button', { name: 'Back' });
}

describe('RestoringNotice', () => {
    it('keeps the desktop buttons by default', async () => {
        const back = await failedNotice();
        expect(back).not.toHaveClass('h-control-48px');
    });

    it('draws the phone\'s 48px buttons with touch', async () => {
        const back = await failedNotice(true);
        expect(back).toHaveClass('h-control-48px');
    });

    it('says the same thing either way', async () => {
        await failedNotice(true);
        expect(screen.getByText('Restore failed — nothing was changed')).toBeInTheDocument();
        expect(screen.getByText('The archive could not be read.')).toBeInTheDocument();
    });
});

describe('RestoreHeading', () => {
    it('sets the paragraph at the desktop\'s 12px by default and at the phone\'s note size with touch', async () => {
        await renderPage(<><RestoreHeading /><RestoreHeading touch /></>);
        const paragraphs = screen.getAllByText(/all users, ledgers, and data/).map((strong) => strong.closest('p')!);
        expect(paragraphs).toHaveLength(2);
        expect(paragraphs[0]).toHaveClass('text-xs');
        expect(paragraphs[1]).not.toHaveClass('text-xs');
        expect(paragraphs[1]).toHaveClass('text-[0.8125rem]');
        expect(paragraphs[0].textContent).toBe(paragraphs[1].textContent);
    });
});
