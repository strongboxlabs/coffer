import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import type { UpgradeStatus } from '@/lib/types';

import { UpgradePanel } from './UpgradePanel';

// The repository token is a credential: a phone's keyboard must not capitalise, correct or
// spell-check it (ADR-0135, token, code and URL fields). The rest of the panel is
// UpgradePanel.test.tsx's.

const STATUS: UpgradeStatus = {
    installed: '0.128.1',
    inAppEnabled: true,
    autoCheck: false,
    privateRepo: true,
    tokenStored: false,
    repository: 'example/coffer',
    installDir: '/srv/coffer',
    hostNote: '',
    host: { state: 'running', at: '2026-10-31T12:00:00Z' },
    latest: null,
    checkedAt: '2026-10-31T10:00:00Z',
    checkError: null,
    updateAvailable: false,
    canStart: false,
    cannotStartReason: null,
    attempt: null,
};

afterEach(() => vi.unstubAllGlobals());

describe('UpgradePanel repository token field', () => {
    it('turns off capitalisation, correction and spell checking, beside its autocomplete', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(STATUS), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
        })));
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
            <QueryClientProvider client={queryClient}>
                <UpgradePanel onOpenBackups={() => {}} />
            </QueryClientProvider>,
        );
        const field = await screen.findByLabelText('New token');
        expect(field).toHaveAttribute('type', 'password');
        expect(field).toHaveAttribute('autocapitalize', 'off');
        expect(field).toHaveAttribute('autocorrect', 'off');
        expect(field).toHaveAttribute('spellcheck', 'false');
        expect(field).toHaveAttribute('autocomplete', 'off');
    });
});
