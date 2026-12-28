import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup } from '@testing-library/react';

import { ledgerAfterReload, rememberedLedger, renderReloadedRail } from '../../../phone/reloadedRailProbe';
import { currentStub, installBankPhoneHarness, LEDGER_ID, renderAt, serve, settled } from './bankPhoneTestKit';

installBankPhoneHarness();

// The phone bank register hides the rail, and the rail is what remembers the last ledger on the
// desktop. The page writes the same memory itself, so a reload of the tab lands on this ledger.
// Every name is invented.

const FIRST = '00000000-0000-0000-0000-000000000020';

beforeEach(() => window.sessionStorage.clear());
afterEach(() => window.sessionStorage.clear());

describe('the last ledger', () => {
    it('is this ledger once the register is open, and a reload of the tab keeps it', async () => {
        serve();
        // Another ledger comes first in the list: a reload that forgot this one would land on it.
        currentStub().on('GET', /^\/api\/ledgers$/, [
            { id: FIRST, name: 'Ledger B', role: 'owner', currencyCode: 'USD' },
            { id: LEDGER_ID, name: 'Ledger A', role: 'owner', currencyCode: 'USD' },
        ]);
        expect(rememberedLedger()).toBeNull();

        renderAt();
        await settled();
        expect(rememberedLedger()).toBe(LEDGER_ID);

        // The reload: the page is gone, the query cache is new, only the tab's storage is kept.
        cleanup();
        renderReloadedRail();
        expect(await ledgerAfterReload()).toBe(LEDGER_ID);
    });
});
