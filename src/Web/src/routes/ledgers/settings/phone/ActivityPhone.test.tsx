import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem } from '@/lib/annotations/fetchStub';
import { triggerLabel } from '@/lib/ledgerOperationDisplay';

import {
    RUNS, ROUTES, installRestHarness, renderSection, run, serveRest, writes,
} from './settingsRestFixtures';

// Settings, Activity on a phone (ADR-0135 D1): the desktop panel's other drawing over `useActivity` and
// `useRunDetail`. A log, read-only: nothing here writes, and the tests hold that as well as what is drawn.
// No money is written. Every name is synthetic.

installRestHarness();

afterEach(() => { cleanup(); });

async function open(served: Parameters<typeof serveRest>[0] = {}) {
    const stub = serveRest({ role: 'viewer', ...served });
    renderSection('phone', 'activity');
    await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
    await screen.findByText(/^\d+ runs$/);
    return stub;
}

/** The labels a choice sheet lists, in order: its close button and its tick are not options. */
const optionsOf = (sheet: HTMLElement) => within(sheet).getAllByRole('button')
    .map((b) => (b.textContent ?? '').replace('✓', ''))
    .filter((t) => t !== '');

const cardOf = (text: string | RegExp) => screen.getByText(text).closest('li') as HTMLElement;

describe('what the section draws', () => {
    it('opens on all operations over the last 3 days, with the run count', async () => {
        const stub = await open();

        expect(screen.getByRole('heading', { level: 2, name: 'Activity' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /^Provider/ })).toHaveTextContent('All operations');
        expect(screen.getByRole('button', { name: /^Period/ })).toHaveTextContent('Last 3 days');
        expect(screen.getByText('2 runs')).toBeInTheDocument();
        const read = stub.callsTo('GET', ROUTES.operations)[0]!;
        expect(read.search.get('days')).toBe('3');
        expect(read.search.has('provider')).toBe(false);
    });

    it('draws a run as the kind, the operation with its connection, the status, when, who and how, and the summary', async () => {
        await open();

        const feed = cardOf(/SimpleFIN/);
        expect(within(feed).getByText('ingest')).toBeInTheDocument();
        expect(within(feed).getByText(/· Bank feed A/)).toBeInTheDocument();
        expect(within(feed).getByText('completed')).toBeInTheDocument();
        expect(within(feed).getByText(new RegExp(`· ${triggerLabel('scheduled')}$`))).toBeInTheDocument();
        expect(within(feed).getByText('4 new · 12 known')).toBeInTheDocument();

        const quotes = cardOf('Quote refresh');
        expect(within(quotes).getByText('quote')).toBeInTheDocument();
        expect(within(quotes).getByText('partial')).toBeInTheDocument();
        expect(within(quotes).getByText(/12 new/)).toBeInTheDocument();
        expect(within(quotes).getByText(/· 1 error$/)).toBeInTheDocument();
    });

    it('says when nothing ran in the period, and counts none', async () => {
        await open({ runs: [] });

        expect(screen.getByText('0 runs')).toBeInTheDocument();
        expect(screen.getByText('No activity in this period.')).toBeInTheDocument();
        expect(screen.getByText('Try a wider period or a different provider.')).toBeInTheDocument();
    });

    it('says it could not load, with the server\'s words (the empty-period line is held in ActivityPanel.loadError.test.tsx)', async () => {
        serveRest({ role: 'viewer' }).on('GET', ROUTES.operations, problem(500, 'Activity is down.'));
        renderSection('phone', 'activity');

        expect(await screen.findByText('Activity is down.')).toBeInTheDocument();
        expect(screen.queryByText('No activity in this period.')).toBeNull();
    });

    it('is the same for an owner, an editor and a viewer, and writes nothing', async () => {
        for (const role of ['owner', 'editor', 'viewer'] as const) {
            const stub = serveRest({ role });
            renderSection('phone', 'activity');
            await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
            await screen.findByText('2 runs');

            expect(screen.queryByRole('button', { name: /undo|retry|sync|remove|delete/i })).toBeNull();
            expect(writes(stub)).toEqual([]);
            cleanup();
        }
    });
});

describe('the pickers', () => {
    it('Provider lists the desktop\'s options in its order, and a pick reads the runs of that provider', async () => {
        const user = userEvent.setup();
        const stub = await open();

        await user.click(screen.getByRole('button', { name: /^Provider/ }));
        const sheet = await screen.findByRole('dialog', { name: 'Provider' });
        expect(optionsOf(sheet).slice(0, 4))
            .toEqual(['All operations', 'SimpleFIN', 'OFX', 'QIF']);
        await user.click(within(sheet).getByRole('button', { name: 'SimpleFIN' }));

        await waitFor(() => expect(stub.callsTo('GET', ROUTES.operations).some((c) => c.search.get('provider') === 'simplefin')).toBe(true));
        expect(screen.getByRole('button', { name: /^Provider/ })).toHaveTextContent('SimpleFIN');
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Provider' })).toBeNull());
    });

    it('Period lists the desktop\'s options, and "All time" asks for no limit of days', async () => {
        const user = userEvent.setup();
        const stub = await open();

        await user.click(screen.getByRole('button', { name: /^Period/ }));
        const sheet = await screen.findByRole('dialog', { name: 'Period' });
        expect(optionsOf(sheet))
            .toEqual(['Last day', 'Last 3 days', 'Last week', 'Last 30 days', 'All time']);
        await user.click(within(sheet).getByRole('button', { name: 'All time' }));

        await waitFor(() => expect(screen.getByRole('button', { name: /^Period/ })).toHaveTextContent('All time'));
        await waitFor(() => {
            const calls = stub.callsTo('GET', ROUTES.operations);
            expect(calls[calls.length - 1]!.search.has('days')).toBe(false);
        });
    });

    it('Last week asks for 7 days', async () => {
        const user = userEvent.setup();
        const stub = await open();

        await user.click(screen.getByRole('button', { name: /^Period/ }));
        await user.click(within(await screen.findByRole('dialog', { name: 'Period' })).getByRole('button', { name: 'Last week' }));

        await waitFor(() => expect(stub.callsTo('GET', ROUTES.operations).some((c) => c.search.get('days') === '7')).toBe(true));
    });
});

describe('opening a run', () => {
    it('gives a toggle only to a run with something behind its line', async () => {
        await open();

        expect(within(cardOf('Quote refresh')).getByRole('button')).toHaveAttribute('aria-expanded', 'false');
        expect(within(cardOf(/SimpleFIN/)).queryByRole('button')).toBeNull();
    });

    it('reads a run\'s detail only once it is opened, and shows the errors by source and account', async () => {
        const user = userEvent.setup();
        const stub = await open();
        expect(stub.callsTo('GET', ROUTES.runDetail)).toHaveLength(0);

        await user.click(within(cardOf('Quote refresh')).getByRole('button'));

        expect(await screen.findByText('ticker-not-resolved')).toBeInTheDocument();
        expect(stub.callsTo('GET', ROUTES.runDetail)).toHaveLength(1);
        expect(screen.getByText('Errors:')).toBeInTheDocument();
        expect(screen.getByText('Fund B')).toBeInTheDocument();
        expect(screen.getByText(/no symbol found/)).toBeInTheDocument();
        expect(within(cardOf('Quote refresh')).getByRole('button')).toHaveAttribute('aria-expanded', 'true');
    });

    it('closes again, and opens again to the same detail', async () => {
        const user = userEvent.setup();
        await open();
        const toggle = () => within(cardOf('Quote refresh')).getByRole('button');

        await user.click(toggle());
        await screen.findByText('ticker-not-resolved');
        await user.click(toggle());

        expect(screen.queryByText('ticker-not-resolved')).toBeNull();
        expect(toggle()).toHaveAttribute('aria-expanded', 'false');
        await user.click(toggle());
        expect(await screen.findByText('ticker-not-resolved')).toBeInTheDocument();
    });

    it('says a detail could not be read, in the card, with the server\'s words', async () => {
        const user = userEvent.setup();
        const stub = await open();
        stub.on('GET', ROUTES.runDetail, problem(500, 'The run is gone.'));

        await user.click(within(cardOf('Quote refresh')).getByRole('button'));

        expect(await screen.findByText('The run is gone.')).toBeInTheDocument();
    });

    it('opens a failed run to its failure message, which only the detail carries', async () => {
        const user = userEvent.setup();
        const failed = run('run-bad', {
            status: 'failed', details: {}, feedConnectionId: null, errorCount: 0,
        });
        const stub = await open({ runs: [failed] });
        stub.on('GET', ROUTES.runDetail, {
            summary: {
                id: 'run-bad', feedConnectionId: null, status: 'failed', txnsFetched: 0, txnsInserted: 0, txnsPromoted: 0,
                txnsAlreadyKnown: 0, txnsStillPending: 0, errorMessage: 'The provider refused the request.',
                startedAt: failed.startedAt, completedAt: failed.completedAt, triggeredByUserId: null,
                errorCount: 0, promotionCount: 0,
            },
            errors: [], promotions: [],
        });

        await user.click(within(cardOf(/SimpleFIN/)).getByRole('button'));

        expect(await screen.findByText('The provider refused the request.')).toBeInTheDocument();
    });

    it('draws the same runs the fixtures list, one card each', async () => {
        await open();

        expect(screen.getAllByRole('listitem')).toHaveLength(RUNS.length);
    });
});
