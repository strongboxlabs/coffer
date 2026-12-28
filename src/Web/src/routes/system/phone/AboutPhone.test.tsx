import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';

import { problem } from '@/lib/annotations/fetchStub';

import { SystemPhone } from './SystemPhone';
import { renderSystem } from './systemPhoneTestKit';

// System, About on a phone (ADR-0135 D1): the desktop's three version rows over the same read, drawn as
// label and value rows. Mocked at `fetch`; the versions are synthetic.

function rowValue(label: string): HTMLElement {
    const region = screen.getByRole('region', { name: 'About' });
    return within(region).getByText(label).closest('div')!;
}

describe('AboutPhone', () => {
    it('draws the UI, API and DB rows with what each layer reports, for a non-admin too', async () => {
        renderSystem({ who: 'member', entries: ['/system?tab=about'], component: SystemPhone });

        expect(await screen.findByText(/schema 139/)).toBeInTheDocument();
        expect(screen.getByText('1.0.0 · build 42 · abc1234 · 2026-06-23')).toBeInTheDocument();
        expect(screen.getByText('schema 139 · 139_global_scheduled_jobs.sql')).toBeInTheDocument();
        for (const label of ['UI', 'API', 'DB']) expect(rowValue(label)).toBeInTheDocument();
        expect(screen.getByText(/Matching UI and API build numbers/)).toBeInTheDocument();
    });

    it('says Unavailable for the API and DB rows when the read failed, with no Retry', async () => {
        const { stub } = renderSystem({ entries: ['/system?tab=about'], component: SystemPhone });
        stub.on('GET', /^\/api\/meta\/version$/, problem(500, 'Down.'));

        expect(await screen.findAllByText('Unavailable')).toHaveLength(2);
        expect(screen.queryByRole('button', { name: /retry/i })).toBeNull();
        // The UI row is the build's own and does not depend on the read.
        expect(rowValue('UI')).toBeInTheDocument();
    });
});
