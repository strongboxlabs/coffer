import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';

import { homeStub, installHomePhoneHarness, LEDGER, renderHomePhone } from './homePhoneTestKit';
import { ledgerAfterReload, rememberedLedger, renderReloadedRail } from '../../phone/reloadedRailProbe';

installHomePhoneHarness();

// The phone Overview hides the rail, and the rail is what remembers the last ledger on the
// desktop. The page writes the same memory itself, so a reload of the tab lands on this ledger.
// Every name is invented.

const FIRST = '00000000-0000-0000-0000-0000000000bb';

beforeEach(() => window.sessionStorage.clear());
afterEach(() => window.sessionStorage.clear());

describe('the last ledger', () => {
    it('is this ledger once the page is open, and a reload of the tab keeps it', async () => {
        const stub = homeStub();
        // Another ledger comes first in the list: a reload that forgot this one would land on it.
        stub.on('GET', /^\/api\/ledgers$/, [
            { id: FIRST, name: 'Ledger B', role: 'owner', currencyCode: 'USD' },
            { id: LEDGER, name: 'Synthetic', role: 'owner', currencyCode: 'USD' },
        ]);
        expect(rememberedLedger()).toBeNull();

        const view = renderHomePhone();
        await screen.findByRole('heading', { level: 1, name: 'Overview' });
        await screen.findByText('Synthetic');
        expect(rememberedLedger()).toBe(LEDGER);

        // The reload: the page is gone, the query cache is new, only the tab's storage is kept.
        view.unmount();
        renderReloadedRail();
        expect(await ledgerAfterReload()).toBe(LEDGER);
    });
});
