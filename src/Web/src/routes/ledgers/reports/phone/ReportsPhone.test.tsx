import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { requestLine } from '@/lib/annotations/fetchStub';

import { CATALOG } from '../catalog';
import { ReportsPhone } from './ReportsPhone';
import {
    THREE, installReportsHarness, renderAtReports, report, serve,
} from './reportsPhoneTestKit';

/**
 * The Reports catalog on a phone (ADR-0135): the saved reports first, then the catalog, one card to a
 * row; the cards' cues are the desktop's; the owner's kebab opens an actions sheet; Edit details is a
 * sheet; Delete asks in a confirm sheet. Mocked at `fetch`; every name is synthetic.
 */

installReportsHarness();

const savedRegion = () => screen.getByRole('group', { name: 'Saved reports' });
/** A saved report's card: its link (everything it says) and the controls beside it. */
const card = (name: string) => within(savedRegion()).getByRole('link', { name: new RegExp(`^${name}`) }).parentElement!;

describe('the Reports catalog on a phone', () => {
    it('draws the title bar, a Menu button, and no rail', async () => {
        serve([]);
        renderAtReports(ReportsPhone);

        expect(await screen.findByRole('button', { name: 'Menu' })).toBeInTheDocument();
        expect(screen.getByRole('heading', { level: 1, name: 'Reports' })).toBeInTheDocument();
        expect(screen.getByRole('region', { name: 'Reports' })).toBeInTheDocument();
    });

    it('lists every report of the catalog, in the catalog\'s order, each with its blurb and a 44px pin', async () => {
        serve([]);
        renderAtReports(ReportsPhone);

        const catalog = (await screen.findByRole('heading', { name: 'Reports', level: 2 })).closest('section')!;
        const links = within(catalog).getAllByRole('link');
        expect(links.map((l) => l.firstElementChild!.textContent)).toEqual(CATALOG.map((c) => c.name));
        expect(within(catalog).getByText('Every transaction in a range, filtered and sorted, ready to export.')).toBeInTheDocument();
        const pin = within(catalog).getByRole('button', { name: 'Pin Net worth to sidebar' });
        expect(pin).toHaveClass('size-control-44px');
    });

    it('draws a card as a 44px name row under the controls, with the blurb across the card under it at 13px', async () => {
        serve([]);
        renderAtReports(ReportsPhone);

        const catalog = (await screen.findByRole('heading', { name: 'Reports', level: 2 })).closest('section')!;
        const link = within(catalog).getByRole('link', { name: /^Net worth/ });
        const [name, blurb] = [...link.children];
        expect(name).toHaveClass('min-h-control-44px');
        expect(name!.querySelector('.truncate')).toHaveClass('text-[0.9375rem]', 'font-semibold');
        expect(blurb).toHaveClass('text-[0.8125rem]');
        // The blurb is set on a 24px line straight under the name row: a two-line blurb is 24px a line, and the
        // card adds no gap or top padding between the row and the blurb.
        expect(blurb).toHaveClass('leading-6');
        expect(blurb).not.toHaveClass('pt-1');
        expect(link).toHaveClass('gap-0');
        expect(link).not.toHaveClass('gap-0.5');
        // The pin overlays the name row's end, a sibling of the link; the blurb has no column of its own beside it.
        expect(link.parentElement).toHaveClass('relative');
        expect(link.nextElementSibling).toContainElement(within(catalog).getByRole('button', { name: 'Pin Net worth to sidebar' }));
        expect(link.nextElementSibling).toHaveClass('absolute', 'right-0', 'top-0');
    });

    it('opens a catalog report as its preset, with no name carried in the link', async () => {
        serve([]);
        renderAtReports(ReportsPhone);

        const catalog = (await screen.findByRole('heading', { name: 'Reports', level: 2 })).closest('section')!;
        const href = new URL(within(catalog).getByRole('link', { name: /^Net worth/ }).getAttribute('href')!, 'http://x');
        expect(href.pathname).toBe('/ledgers/ledger-1/reports/view');
        expect(href.searchParams.get('kind')).toBe('net-worth');
        expect(href.searchParams.has('name')).toBe(false);
        expect(href.searchParams.has('saved')).toBe(false);
    });
});

describe('the saved reports', () => {
    it('are first, with a Saved heading and the count, and the Reports catalog after them', async () => {
        serve(THREE());
        renderAtReports(ReportsPhone);

        await screen.findByRole('button', { name: 'More actions for Report A' });
        expect(screen.getByText('3 saved')).toBeInTheDocument();
        const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
        expect(headings).toEqual(['Saved', 'Reports']);
    });

    it('say the empty copy when read and empty, and no Saved heading', async () => {
        serve([]);
        renderAtReports(ReportsPhone);

        expect(await screen.findByText('Open a report, adjust it, and save it to keep it.')).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Saved' })).toBeNull();
    });

    it('say their name, the owner\'s description, what they ask and whose they are', async () => {
        serve(THREE());
        renderAtReports(ReportsPhone);

        await screen.findByRole('button', { name: 'More actions for Report A' });
        const mine = within(card('Report A'));
        expect(mine.getByText('What report A is for.')).toBeInTheDocument();
        expect(mine.getByText('Expenses · by category · quarterly · year to date')).toBeInTheDocument();
        expect(mine.getByText('Shared')).toBeInTheDocument();

        expect(within(card('Report B')).getByText('Shared by Member B')).toBeInTheDocument();

        // Private and undescribed: its name and its question, nothing else to say.
        const plain = card('Report C');
        expect(within(plain).getByText('Expenses · by category · quarterly · year to date')).toBeInTheDocument();
        expect(within(plain).queryByText(/^Shared/)).toBeNull();
        expect(within(plain).queryByText('What report A is for.')).toBeNull();
    });

    it('stay in alphabetical order, as the server lists them', async () => {
        serve(THREE());
        renderAtReports(ReportsPhone);

        await screen.findByRole('button', { name: 'More actions for Report A' });
        expect(within(savedRegion()).getAllByRole('link').map((l) => l.firstElementChild!.textContent))
            .toEqual(['Report A', 'Report B', 'Report C']);
    });

    it('open the report they describe, as saved, with its name', async () => {
        serve([report('rep-a', 'Report A')]);
        renderAtReports(ReportsPhone);

        await screen.findByRole('button', { name: 'More actions for Report A' });
        const href = new URL(within(savedRegion()).getByRole('link', { name: /^Report A/ }).getAttribute('href')!, 'http://x');
        expect(href.searchParams.get('saved')).toBe('rep-a');
        expect(href.searchParams.get('name')).toBe('Report A');
    });

    it('give the owner a 44px kebab and give another person\'s card only its pin', async () => {
        serve(THREE());
        renderAtReports(ReportsPhone);

        const kebab = await screen.findByRole('button', { name: 'More actions for Report A' });
        expect(kebab).toHaveClass('size-control-44px');
        expect(kebab).toHaveAttribute('aria-haspopup', 'dialog');

        const others = within(card('Report B'));
        expect(others.getByRole('button', { name: /Report B/ })).toHaveAccessibleName('Unpin Report B');
        expect(others.getAllByRole('button')).toHaveLength(1);
    });

    it('say they could not be read, with a Retry, and not the empty copy', async () => {
        serve([], { listFails: true });
        renderAtReports(ReportsPhone);

        const alert = await within(await screen.findByRole('group', { name: 'Saved reports' })).findByRole('alert');
        expect(alert).toHaveTextContent('The saved reports could not be read.');
        expect(within(savedRegion()).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
        expect(screen.queryByText('Open a report, adjust it, and save it to keep it.')).toBeNull();
        // The catalog does not wait for them.
        expect(screen.getByRole('heading', { name: 'Reports', level: 2 })).toBeInTheDocument();
    });

    it('say they are loading before they are read, and not the empty copy', async () => {
        serve([]);
        // The saved reports' request never answers; everything else is routed.
        const routed = globalThis.fetch;
        vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
            const { method, raw } = requestLine(input, init);
            return method === 'GET' && /\/reports\/saved$/.test(new URL(raw, 'http://localhost').pathname)
                ? new Promise<Response>(() => {})
                : routed(input, init);
        });
        renderAtReports(ReportsPhone);

        // Anchored on the loading state, which only this region draws.
        expect(await within(await screen.findByRole('group', { name: 'Saved reports' }))
            .findByLabelText('Loading saved reports')).toHaveAttribute('aria-busy', 'true');
        expect(screen.queryByText('Open a report, adjust it, and save it to keep it.')).toBeNull();
    });
});

describe('a saved report\'s actions sheet', () => {
    it('offers Edit details… and Delete, in the desktop menu\'s words and order, under the report\'s name', async () => {
        serve(THREE());
        const user = userEvent.setup();
        renderAtReports(ReportsPhone);

        await user.click(await screen.findByRole('button', { name: 'More actions for Report A' }));
        const sheet = await screen.findByRole('dialog', { name: 'Report A' });
        expect(within(sheet).getAllByRole('button').map((b) => b.textContent).filter((t) => t === 'Edit details…' || t === 'Delete'))
            .toEqual(['Edit details…', 'Delete']);
    });

    it('opens Edit details as a sheet, the report\'s details in it', async () => {
        serve(THREE());
        const user = userEvent.setup();
        renderAtReports(ReportsPhone);

        await user.click(await screen.findByRole('button', { name: 'More actions for Report A' }));
        await user.click(within(await screen.findByRole('dialog', { name: 'Report A' })).getByRole('button', { name: 'Edit details…' }));

        const sheet = await screen.findByRole('dialog', { name: 'Edit details' });
        expect(within(sheet).getByLabelText('Name')).toHaveValue('Report A');
        expect(within(sheet).getByRole('checkbox', { name: 'Share with this ledger' })).toBeChecked();
        // The actions sheet closed first: one sheet at a time.
        expect(screen.queryByRole('dialog', { name: 'Report A' })).toBeNull();
    });
});

describe('deleting a saved report', () => {
    it('asks in a confirm sheet, names the report, and takes the card away on Delete', async () => {
        const reports = THREE();
        const stub = serve(reports);
        const user = userEvent.setup();
        renderAtReports(ReportsPhone);

        await user.click(await screen.findByRole('button', { name: 'More actions for Report C' }));
        await user.click(within(await screen.findByRole('dialog', { name: 'Report C' })).getByRole('button', { name: 'Delete' }));

        const confirm = await screen.findByRole('dialog', { name: 'Delete this report?' });
        expect(within(confirm).getByText(/Report C/)).toBeInTheDocument();
        await user.click(within(confirm).getByRole('button', { name: 'Delete' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(stub.callsTo('DELETE', /\/reports\/saved\/rep-c$/)).toHaveLength(1);
        await waitFor(() => expect(screen.queryByRole('link', { name: /^Report C/ })).toBeNull());
        expect(screen.getByText('2 saved')).toBeInTheDocument();
    });

    it('does nothing on Cancel', async () => {
        const stub = serve(THREE());
        const user = userEvent.setup();
        renderAtReports(ReportsPhone);

        await user.click(await screen.findByRole('button', { name: 'More actions for Report C' }));
        await user.click(within(await screen.findByRole('dialog', { name: 'Report C' })).getByRole('button', { name: 'Delete' }));
        await user.click(within(await screen.findByRole('dialog', { name: 'Delete this report?' })).getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(stub.callsTo('DELETE', /\/reports\/saved\//)).toHaveLength(0);
        expect(screen.getByRole('link', { name: /^Report C/ })).toBeInTheDocument();
    });

    it('gives focus to the saved reports\' region when the last card goes', async () => {
        serve([report('rep-1', 'Monthly spending')]);
        const user = userEvent.setup();
        renderAtReports(ReportsPhone);

        await user.click(await screen.findByRole('button', { name: 'More actions for Monthly spending' }));
        await user.click(within(await screen.findByRole('dialog', { name: 'Monthly spending' })).getByRole('button', { name: 'Delete' }));
        await user.click(within(await screen.findByRole('dialog', { name: 'Delete this report?' })).getByRole('button', { name: 'Delete' }));

        expect(await screen.findByText('Open a report, adjust it, and save it to keep it.')).toBeInTheDocument();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        const saved = screen.getByRole('group', { name: 'Saved reports' });
        await waitFor(() => expect(saved).toHaveFocus());
    });
});

describe('pinning from a card', () => {
    it('pins a catalog report with the desktop\'s request', async () => {
        const stub = serve([]).on('PUT', /\/reports\/pins\/catalog\/net-worth$/, undefined);
        const user = userEvent.setup();
        renderAtReports(ReportsPhone);

        await user.click(await screen.findByRole('button', { name: 'Pin Net worth to sidebar' }));
        await waitFor(() => expect(stub.callsTo('PUT', /\/reports\/pins\/catalog\/net-worth$/)).toHaveLength(1));
    });

    it('unpins a saved report with the desktop\'s request', async () => {
        const stub = serve(THREE()).on('DELETE', /\/reports\/pins\/saved\/rep-b$/, undefined);
        const user = userEvent.setup();
        renderAtReports(ReportsPhone);

        await user.click(await screen.findByRole('button', { name: 'Unpin Report B' }));
        await waitFor(() => expect(stub.callsTo('DELETE', /\/reports\/pins\/saved\/rep-b$/)).toHaveLength(1));
    });
});
