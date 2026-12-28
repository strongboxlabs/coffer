import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { stubFetch } from '@/lib/annotations/fetchStub';
import type { DriveSyncStatus } from '@/lib/types';

import { GoogleDriveSyncCard } from './GoogleDriveSyncCard';

// The Drive card's return from the provider carries `?drive=<result>`; the card says what happened and
// takes the parameter off the address (ADR-0135, the section routes). Taking it off must leave the
// browser's history entry as it was: the router's own keys, a sheet's entry and the marker a section
// page opened from the index carries all live in `history.state`, and an entry written with no state
// loses them, so the page's Back no longer knows where it is. Synthetic state only.

const CONNECTED: DriveSyncStatus = {
    enabled: true, connected: true, connectedEmail: 'user-a@example.com', folderName: 'Coffer Backups [a1b2c3]',
    installId: 'a1b2c3', lastSyncAt: '2026-06-24T03:15:00Z', lastSyncStatus: 'ok', lastSyncError: null,
};

const HISTORY_STATE = { __TSR_index: 3, key: 'entry-a', fromIndex: true, __cofferSheet: 1 };

function renderCard() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
        <QueryClientProvider client={queryClient}>
            <GoogleDriveSyncCard />
        </QueryClientProvider>,
    );
}

beforeEach(() => {
    stubFetch().on('GET', /^\/api\/admin\/drive-sync$/, CONNECTED);
});

afterEach(() => {
    window.history.replaceState(null, '', '/');
});

describe('GoogleDriveSyncCard, the ?drive= return', () => {
    it('takes the parameter off the address and keeps the history entry\'s state', async () => {
        window.history.replaceState(HISTORY_STATE, '', '/system?tab=backups&drive=connected');

        renderCard();

        expect(await screen.findByText('Google Drive connected.')).toBeInTheDocument();
        expect(window.location.pathname + window.location.search).toBe('/system?tab=backups');
        expect(window.history.state).toEqual(HISTORY_STATE);
    });

    it('keeps the state for a cancelled authorisation too, and leaves other parameters alone', async () => {
        window.history.replaceState(HISTORY_STATE, '', '/system?tab=backups&drive=denied');

        renderCard();

        expect(await screen.findByText('Authorization was cancelled.')).toBeInTheDocument();
        expect(window.location.search).toBe('?tab=backups');
        expect(window.history.state).toEqual(HISTORY_STATE);
    });

    it('writes nothing to the history when the address carries no drive result', async () => {
        window.history.replaceState(HISTORY_STATE, '', '/system?tab=backups');

        renderCard();

        expect(await screen.findByText('user-a@example.com')).toBeInTheDocument();
        expect(window.location.search).toBe('?tab=backups');
        expect(window.history.state).toEqual(HISTORY_STATE);
    });
});
