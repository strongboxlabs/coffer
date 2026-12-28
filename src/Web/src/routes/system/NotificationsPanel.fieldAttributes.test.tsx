import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import * as apiModule from '@/lib/api';

import { NotificationsPanel } from './NotificationsPanel';

// A webhook or ping URL carries its own token: a phone's keyboard must not capitalise or
// correct it (ADR-0135, token, code and URL fields).

describe('system NotificationsPanel URL field', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        vi.spyOn(apiModule, 'fetchNotificationProviders').mockResolvedValue([
            { subscriberKey: 'webhook', displayName: 'Webhook', detectsAbsence: false, monitors: [] },
        ]);
        vi.spyOn(apiModule, 'fetchSystemEvents').mockResolvedValue([]);
        vi.spyOn(apiModule, 'fetchNotificationSubscribers').mockResolvedValue({
            subscribers: [], monitorCoverage: {},
        });
    });

    it('turns off capitalisation and correction, and stays a url field', async () => {
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
            <QueryClientProvider client={queryClient}>
                <NotificationsPanel />
            </QueryClientProvider>,
        );
        const field = await screen.findByLabelText(/^URL/i);
        expect(field).toHaveAttribute('type', 'url');
        expect(field).toHaveAttribute('autocapitalize', 'off');
        expect(field).toHaveAttribute('autocorrect', 'off');
    });
});
