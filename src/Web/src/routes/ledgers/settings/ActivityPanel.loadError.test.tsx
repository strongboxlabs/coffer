import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';

import { problem } from '@/lib/annotations/fetchStub';

import {
    ROUTES, installRestHarness, renderSection, serveRest, type Layout,
} from './phone/settingsRestFixtures';

// Settings, Activity when its read failed, on both layouts (ADR-0135, defects fixed in the same change). The
// page said "No activity in this period." under the error, as if the read had come back empty: a claim that
// nothing ran, made by a list that could not be fetched. Both layouts draw the same read, so both are held.
// Every name is synthetic.

installRestHarness();

afterEach(() => { cleanup(); });

describe.each<Layout>(['desktop', 'phone'])('Activity, on the %s layout, when the runs could not be read', (layout) => {
    it('says so, and does not say that nothing ran in the period', async () => {
        serveRest({ role: 'viewer' }).on('GET', ROUTES.operations, problem(500, 'Activity is down.'));
        renderSection(layout, 'activity');

        expect(await screen.findByText('Activity is down.')).toBeInTheDocument();
        await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
        expect(screen.queryByText('No activity in this period.')).toBeNull();
    });

    it('still says it for a period that came back empty', async () => {
        serveRest({ role: 'viewer', runs: [] });
        renderSection(layout, 'activity');

        expect(await screen.findByText('No activity in this period.')).toBeInTheDocument();
        expect(screen.queryByRole('alert')).toBeNull();
    });
});
