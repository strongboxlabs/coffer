import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { MasterKeyPanel } from './MasterKeyPanel';
import * as masterKeyApi from '@/lib/api/masterKey';
import { collected, keptByClient } from './keptByClientTestKit';

// Where key material may live while the panel is open and after it is hidden (ADR-0092 D2/D4, and
// ADR-0135, the key's lifetime in the mutation cache). The shown key and a rotation's new key are the
// results of mutations, and a mutation's result stays in the client's mutation cache for its garbage
// time after nothing observes it, so Hide has to drop that copy too, not only the panel's own state.
// Both keys are synthetic.

const REVEALED_KEY = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
const ROTATED_KEY = 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=';

function renderPanel() {
    const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const view = render(
        <QueryClientProvider client={queryClient}>
            <MasterKeyPanel />
        </QueryClientProvider>,
    );
    return { ...view, queryClient };
}

describe('MasterKeyPanel, where the key lives', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        vi.spyOn(masterKeyApi, 'fetchMasterKeyStatus').mockResolvedValue({
            kekId: 'v1', path: '/app/data/master.key', fingerprint: 'A1B2C3D4E5F60718',
        });
    });

    it('keeps a shown key out of the mutation cache once it is hidden', async () => {
        vi.spyOn(masterKeyApi, 'revealMasterKey').mockResolvedValue({ keyBase64: REVEALED_KEY, kekId: 'v1' });
        const user = userEvent.setup();
        const { queryClient } = renderPanel();
        await screen.findByText('v1');

        await user.click(screen.getByRole('button', { name: /show key/i }));
        expect(await screen.findByText(REVEALED_KEY)).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: /^hide$/i }));
        await collected();

        expect(screen.queryByText(REVEALED_KEY)).toBeNull();
        expect(keptByClient(queryClient)).not.toContain(REVEALED_KEY);
    });

    it('keeps a shown key out of the mutation cache once the panel is gone', async () => {
        vi.spyOn(masterKeyApi, 'revealMasterKey').mockResolvedValue({ keyBase64: REVEALED_KEY, kekId: 'v1' });
        const user = userEvent.setup();
        const { queryClient, unmount } = renderPanel();
        await screen.findByText('v1');
        await user.click(screen.getByRole('button', { name: /show key/i }));
        expect(await screen.findByText(REVEALED_KEY)).toBeInTheDocument();

        unmount();
        await collected();

        expect(keptByClient(queryClient)).not.toContain(REVEALED_KEY);
    });

    it('keeps a rotation\'s new key out of the mutation cache once it is hidden', async () => {
        vi.spyOn(masterKeyApi, 'rotateMasterKey').mockResolvedValue({
            keyBase64: ROTATED_KEY,
            kekId: 'v2',
            ledgersRotated: 0,
            backupPassphraseRotated: false,
            driveTokenRotated: false,
            notificationTargetsRotated: 0,
            oauthKeysRotated: false,
            upgradeTokenRotated: false,
            previousKeyArchivedAt: null,
            restartPending: true,
        });
        const user = userEvent.setup();
        const { queryClient } = renderPanel();
        await screen.findByText('v1');

        await user.type(screen.getByLabelText(/to confirm/i), 'rotate');
        await user.click(screen.getByRole('button', { name: /rotate master key/i }));
        expect(await screen.findByText(ROTATED_KEY)).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: /^hide$/i }));
        await collected();

        expect(screen.queryByText(ROTATED_KEY)).toBeNull();
        expect(keptByClient(queryClient)).not.toContain(ROTATED_KEY);
    });
});
