import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { ReportSpec } from '@/types/report';

import { COMPARE_HINT, DAY_PERIOD_HINT } from '../reportSpec';
import {
    OPENED, historyIndex, installFrameHarness, renderFrame, savedReport, settle,
} from './frameTestKit';

/**
 * The phone report frame (ADR-0135): its title bar, Edited chip, settings line and the Settings sheet's staged
 * apply, through the real router on the browser's history, the server mocked at fetch. Every name is invented.
 */

installFrameHarness();

const SPARSE_CHART = {
    measure: 'Spending', groupBy: 'Category', bucket: 'Month', rollup: true, view: 'chart', chartStack: 'grouped',
} as unknown as ReportSpec;

const SEARCH = 'measure=Spending&groupBy=Category&bucket=Month&dateMode=Sliding&windowCount=12&windowUnit=Month&windowAlign=true';

const settingsButton = () => screen.getByRole('button', { name: /^Settings/ });
const done = () => screen.getByRole('button', { name: 'Done' });

describe('the frame', () => {
    it('draws the title bar, the settings line in the controls\' words and the Settings and Filter buttons', async () => {
        renderFrame({ search: SEARCH });

        // Anchored on the title the bar draws.
        expect(await screen.findByRole('heading', { level: 1, name: 'Income and Expenses' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Reports' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'More' })).toBeInTheDocument();
        expect(screen.getByText('Expenses · Category · Month · Last 12 months · Posted')).toBeInTheDocument();
        expect(settingsButton()).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Filter' })).toBeInTheDocument();
        expect(screen.getByText('Body A')).toBeInTheDocument();
    });

    it('names the report by its URL name, and by the kind\'s default otherwise', async () => {
        renderFrame({ search: `${SEARCH}&name=Report%20A` });
        expect(await screen.findByRole('heading', { level: 1, name: 'Report A' })).toBeInTheDocument();
    });

    it('draws no Filter for the Loan schedule, which has none', async () => {
        renderFrame({ kind: 'loan-schedule', search: 'kind=loan-schedule' });

        expect(await screen.findByRole('heading', { level: 1, name: 'Loan schedule' })).toBeInTheDocument();
        expect(settingsButton()).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /^Filter/ })).toBeNull();
    });
});

describe('Edited', () => {
    it('is said only when the open report differs from the saved one, with Revert beside it', async () => {
        const user = userEvent.setup();
        const { searchOf } = renderFrame({
            search: OPENED.replace('groupBy=Category', 'groupBy=Payee'),
            reports: [savedReport()],
        });

        expect(await screen.findByText('Edited')).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Revert' }));

        await waitFor(() => expect(searchOf().groupBy).toBe('Category'));
        expect(searchOf().saved).toBe('rep-1');
        await waitFor(() => expect(screen.queryByText('Edited')).toBeNull());
    });

    it('never marks a report Edited by itself: a saved report opened as it was saved stays as it is, and nothing is written', async () => {
        const { navigate } = renderFrame({ search: OPENED, reports: [savedReport()] });

        // Anchored on the saved report's own description, which only its read draws.
        expect(await screen.findByText('What report A is for.')).toBeInTheDocument();
        await settle();
        expect(screen.queryByText('Edited')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Revert' })).toBeNull();
        expect(navigate).not.toHaveBeenCalled();
    });

    it('keeps a grouped chart grouped: nothing in the frame sets Bars on its own', async () => {
        const { navigate, searchOf } = renderFrame({
            search: `${OPENED.replace('view=table', 'view=chart').replace('chartStack=stacked', 'chartStack=grouped')}`,
            reports: [savedReport({ spec: SPARSE_CHART })],
        });

        expect(await screen.findByText('What report A is for.')).toBeInTheDocument();
        await settle();
        expect(searchOf().chartStack).toBe('grouped');
        expect(screen.queryByText('Edited')).toBeNull();
        expect(navigate).not.toHaveBeenCalled();
    });
});


describe('the Settings sheet applies once', () => {
    it('changes nothing in the URL while it is used, writes one replace on Done, and discards on Close', async () => {
        const user = userEvent.setup();
        const { navigate, searchOf } = renderFrame({ search: SEARCH });
        await screen.findByRole('heading', { level: 1 });
        const page = historyIndex();

        await user.click(settingsButton());
        const sheet = await screen.findByRole('dialog', { name: 'Settings' });
        // Measure → Both, then Group by → Payee, each through its own choice sheet.
        await user.click(within(sheet).getByRole('button', { name: /Measure/ }));
        await user.click(await screen.findByRole('button', { name: 'Both' }));
        await user.click(within(sheet).getByRole('button', { name: /Group by/ }));
        await user.click(await screen.findByRole('button', { name: 'Payee' }));

        // The sheet's rows read the draft; the report under it is as it was.
        expect(within(sheet).getByRole('button', { name: /Measure.*Both/ })).toBeInTheDocument();
        expect(navigate).not.toHaveBeenCalled();
        expect(searchOf().measure).toBe('Spending');

        await user.click(done());
        await waitFor(() => expect(searchOf().measure).toBe('Net'));
        expect(searchOf().groupBy).toBe('Payee');
        expect(navigate).toHaveBeenCalledTimes(1);
        expect(navigate.mock.calls[0]![0]).toMatchObject({ replace: true });
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull());
        // The page stayed: the history was given back, not walked off, and the write left no entry of the sheet's behind.
        await settle();
        expect(window.location.pathname).toBe('/ledgers/ledger-1/reports/view');
        expect(historyIndex()).toBe(page);
        expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
    });

    it('discards the draft when the sheet is closed', async () => {
        const user = userEvent.setup();
        const { navigate, searchOf } = renderFrame({ search: SEARCH });
        await screen.findByRole('heading', { level: 1 });

        await user.click(settingsButton());
        const sheet = await screen.findByRole('dialog', { name: 'Settings' });
        await user.click(within(sheet).getByRole('button', { name: /Measure/ }));
        await user.click(await screen.findByRole('button', { name: 'Both' }));
        await user.click(within(sheet).getByRole('button', { name: 'Close' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull());
        expect(navigate).not.toHaveBeenCalled();
        expect(searchOf().measure).toBe('Spending');
        // A second opening starts from the report, not from the discarded draft.
        await user.click(settingsButton());
        expect(await screen.findByRole('button', { name: /Measure.*Expenses/ })).toBeInTheDocument();
    });

    it('discards the draft on the browser\'s Back, which closes the sheet and nothing else', async () => {
        const user = userEvent.setup();
        const { navigate, searchOf } = renderFrame({ search: SEARCH });
        await screen.findByRole('heading', { level: 1 });

        await user.click(settingsButton());
        const sheet = await screen.findByRole('dialog', { name: 'Settings' });
        await user.click(within(sheet).getByRole('button', { name: /Measure/ }));
        await user.click(await screen.findByRole('button', { name: 'Both' }));
        window.history.back();

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull());
        expect(navigate).not.toHaveBeenCalled();
        expect(searchOf().measure).toBe('Spending');
        expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
    });

    it('writes nothing on Done when nothing was changed', async () => {
        const user = userEvent.setup();
        const { navigate } = renderFrame({ search: SEARCH });
        await screen.findByRole('heading', { level: 1 });

        await user.click(settingsButton());
        await screen.findByRole('dialog', { name: 'Settings' });
        await user.click(done());

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull());
        expect(navigate).not.toHaveBeenCalled();
    });
});

describe('what a control cannot take is listed with its reason', () => {
    it('lists Day with the desktop\'s hint on a range too long for day columns, and turns it off as the range is staged', async () => {
        const user = userEvent.setup();
        const { searchOf } = renderFrame({ search: SEARCH.replace('bucket=Month', 'bucket=Day').replace('windowCount=12', 'windowCount=1').replace('windowUnit=Month', 'windowUnit=Month') });
        await screen.findByRole('heading', { level: 1 });

        await user.click(settingsButton());
        const sheet = await screen.findByRole('dialog', { name: 'Settings' });
        // Stage a long range: Day, which a long range cannot draw, goes back to Month in the draft.
        await user.click(within(sheet).getByRole('button', { name: /Range/ }));
        await user.click(await screen.findByRole('button', { name: 'Last 5 years' }));
        expect(within(sheet).getByRole('button', { name: /Period.*Month/ })).toBeInTheDocument();

        await user.click(within(sheet).getByRole('button', { name: /Period/ }));
        const day = await screen.findByRole('button', { name: /^Day/ });
        expect(day).toHaveAttribute('aria-disabled', 'true');
        expect(within(day).getByText(DAY_PERIOD_HINT)).toBeInTheDocument();
        // Heard, and does nothing.
        await user.click(day);
        expect(screen.getByRole('dialog', { name: 'Period' })).toBeInTheDocument();
        expect(searchOf().bucket).toBe('Day');
    });

    it('lists Compare\'s comparisons with the desktop\'s hint on a range with no start', async () => {
        const user = userEvent.setup();
        renderFrame({ search: 'measure=Spending&groupBy=Category&bucket=Month&dateMode=Static' });
        await screen.findByRole('heading', { level: 1 });

        await user.click(settingsButton());
        const sheet = await screen.findByRole('dialog', { name: 'Settings' });
        expect(within(sheet).getByText(COMPARE_HINT)).toBeInTheDocument();
        await user.click(within(sheet).getByRole('button', { name: /Compare/ }));
        const previous = await screen.findByRole('button', { name: /^Previous period/ });
        expect(previous).toHaveAttribute('aria-disabled', 'true');
        expect(within(previous).getByText(COMPARE_HINT)).toBeInTheDocument();
    });
});
