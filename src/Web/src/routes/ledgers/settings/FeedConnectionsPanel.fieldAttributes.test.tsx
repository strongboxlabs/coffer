import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import * as apiModule from '@/lib/api';

import { FeedConnectionsPanel } from './FeedConnectionsPanel';

// A pasted setup token is a credential: a phone's keyboard must not capitalise, correct or
// spell-check it (ADR-0135, token, code and URL fields). One field, both layouts draw it.

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';

describe('FeedConnectionsPanel setup token field', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        vi.spyOn(apiModule, 'fetchVisibleLedgers').mockResolvedValue([
            { id: LEDGER_ID, name: 'Ledger A', role: 'owner', currencyCode: 'USD' },
        ]);
        vi.spyOn(apiModule, 'fetchFeedConnections').mockResolvedValue([]);
    });

    it('turns off capitalisation, correction and spell checking, beside its autocomplete', async () => {
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
            <QueryClientProvider client={queryClient}>
                <FeedConnectionsPanel ledgerId={LEDGER_ID} />
            </QueryClientProvider>,
        );
        const field = await screen.findByLabelText(/simplefin setup token/i);
        expect(field).toHaveAttribute('autocapitalize', 'off');
        expect(field).toHaveAttribute('autocorrect', 'off');
        expect(field).toHaveAttribute('spellcheck', 'false');
        expect(field).toHaveAttribute('autocomplete', 'off');
    });
});
