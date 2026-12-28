import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen } from '@testing-library/react';

import { stubFetch } from '@/lib/annotations/fetchStub';
import type { McpClient } from '@/lib/api';

import { McpConnectedAppsPhone } from './McpConnectedAppsPhone';
import { renderSection, settleHistory } from './sysCTestKit';

/**
 * The connected apps' disclosure on a phone (ADR-0135, "System sections on a phone"): the callback addresses
 * open from a summary that says it opens, with the chevron the rest of the phone's disclosures lead with.
 * Every name and address is synthetic.
 */

const CLIENT_A: McpClient = {
    clientId: 'c-a', displayName: 'Client A', clientType: 'public',
    redirectUris: ['http://localhost:3118/callback'], liveConnections: 0, registeredAt: '2026-10-01T12:00:00Z',
};

afterEach(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    cleanup();
    await settleHistory();
    window.history.replaceState(null, '', '/');
});

describe('McpConnectedAppsPhone layout', () => {
    it('leads the Callback addresses summary with a chevron that turns when the list is open', async () => {
        stubFetch()
            .on('GET', /^\/api\/admin\/mcp\/connections$/, [])
            .on('GET', /^\/api\/admin\/mcp\/clients$/, [CLIENT_A])
            .on('GET', /^\/api\/admin\/system-settings\/mcp$/, { enabled: true, active: true, configForced: false, writesEnabled: false, writesActive: false, writesConfigForced: false, publicUrl: 'https://mcp.example.test' });
        await renderSection(<McpConnectedAppsPhone />);

        const summary = (await screen.findByText('Callback addresses')).closest('summary')!;
        const chevron = summary.firstElementChild!;
        expect(chevron.tagName.toLowerCase()).toBe('svg');
        expect(chevron).toHaveAttribute('aria-hidden', 'true');
        expect(chevron).toHaveClass('flex-none', 'group-open:rotate-90');
        // `group` on the details is what turns it.
        expect(summary.closest('details')).toHaveClass('group');
    });
});
