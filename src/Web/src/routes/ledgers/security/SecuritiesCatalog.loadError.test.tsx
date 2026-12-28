import { describe, expect, it } from 'vitest';
import { act, screen } from '@testing-library/react';

import { problem } from '@/lib/annotations/fetchStub';

import {
    LEDGER, ROUTES, currentStub, installSecurityHarness, renderCatalog, serveCatalog, summary,
} from './phone/securityPhoneTestKit';

/**
 * The catalog when its read fails, on both layouts: it says the read failed and does not also say
 * that the ledger has no securities, which it does not know.
 */

installSecurityHarness();

describe('The Securities catalog when its read fails', () => {
    it.each(['desktop', 'phone'] as const)('says the read failed, and not that there are none, on the %s layout', async (layout) => {
        serveCatalog([]);
        currentStub().on('GET', ROUTES.list, () => problem(500, 'The securities are out.'));
        renderCatalog(layout);

        // Anchored on the settled failure: the empty wording is absent beside it, not merely not yet drawn.
        expect(await screen.findByText('The securities are out.')).toBeInTheDocument();
        expect(screen.queryByText('No securities yet.')).toBeNull();
        expect(screen.queryByText('Add one manually or import from Moneydance.')).toBeNull();
    });

    it.each(['desktop', 'phone'] as const)('keeps the securities already loaded when a later read fails, on the %s layout', async (layout) => {
        serveCatalog([summary({ id: 's1', name: 'Fund A' })]);
        const { queryClient } = renderCatalog(layout);
        await screen.findByText('Fund A');
        currentStub().on('GET', ROUTES.list, () => problem(500, 'The securities are out.'));

        await act(() => queryClient.invalidateQueries({ queryKey: ['securities', LEDGER] }));

        expect(await screen.findByText('The securities are out.')).toBeInTheDocument();
        expect(screen.getByText('Fund A')).toBeInTheDocument();
    });
});
