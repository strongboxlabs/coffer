import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import * as apiModule from '@/lib/api';

import { NotificationsPanel } from './NotificationsPanel';

// A webhook or ping URL carries its own token: a phone's keyboard must not capitalise or
// correct it (ADR-0135, token, code and URL fields).

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';

describe('ledger NotificationsPanel URL field', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        vi.spyOn(apiModule, 'fetchLedgerNotificationProviders').mockResolvedValue([
            { subscriberKey: 'webhook', displayName: 'Webhook', detectsAbsence: false, monitors: [] },
        ]);
        vi.spyOn(apiModule, 'fetchLedgerEvents').mockResolvedValue([]);
        vi.spyOn(apiModule, 'fetchVisibleLedgers').mockResolvedValue([
            { id: LEDGER_ID, name: 'Ledger A', role: 'owner', currencyCode: 'USD' },
        ]);
        vi.spyOn(apiModule, 'fetchLedgerNotifications').mockResolvedValue({
            subscribers: [], monitorCoverage: {}, monitorsWatchingNothing: [],
        });
    });

    it('turns off capitalisation and correction, and stays a url field', async () => {
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
            <QueryClientProvider client={queryClient}>
                <NotificationsPanel ledgerId={LEDGER_ID} />
            </QueryClientProvider>,
        );
        const field = await screen.findByLabelText(/^URL/i);
        expect(field).toHaveAttribute('type', 'url');
        expect(field).toHaveAttribute('autocapitalize', 'off');
        expect(field).toHaveAttribute('autocorrect', 'off');
    });
});
