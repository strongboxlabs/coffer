import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem } from '@/lib/annotations/fetchStub';
import { LAYOUT_STORAGE_KEY, writeLayoutPreference } from '@/lib/layoutMode';

import { LandingPage } from '../LandingPage';
import { demoExamplesMissingText } from '../demoBuild';
import { HubPhone } from './HubPhone';
import {
    LEDGER_A, LEDGER_B, LEDGER_C, demoJob, ledger, renderHub, serveHub,
} from './hubTestKit';

/**
 * Manage ledgers on a phone (ADR-0135, the hub), mocked at `fetch`: the desktop page's data and words
 * in the phone's shape. Every name is synthetic.
 */

const originalMatchMedia = window.matchMedia;

afterEach(() => {
    cleanup();
    writeLayoutPreference('auto');
    window.localStorage.removeItem(LAYOUT_STORAGE_KEY);
    window.matchMedia = originalMatchMedia;
    vi.unstubAllGlobals();
});

const TWO = [ledger(LEDGER_A, 'Ledger A', 'owner'), ledger(LEDGER_B, 'Ledger B', 'viewer')];

/** The three actions under the subtitle, in order. */
const ACTIONS = ['Import from Moneydance', 'Demo ledger', 'New ledger'];

describe('the title bar and the actions', () => {
    it('draws the Menu button and "Manage ledgers", and no rail', async () => {
        serveHub({ ledgers: TWO });
        renderHub(HubPhone);

        expect(await screen.findByRole('heading', { level: 1, name: 'Manage ledgers' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Menu' })).toHaveClass('size-control-44px');
        expect(screen.queryByRole('button', { name: 'Customise' })).toBeNull();
    });

    it('prints the desktop subtitle in the phone\'s wording: Tap, not Click', async () => {
        serveHub({ ledgers: TWO });
        renderHub(HubPhone);

        const subtitle = await screen.findByText('Every book you have access to. Tap into one to see its accounts.');
        expect(subtitle).toHaveClass('text-[0.8125rem]');
        expect(screen.queryByText(/Click into one/)).toBeNull();
    });

    it('stacks Import, Demo ledger and New ledger as full-width 48px secondary buttons with their icons', async () => {
        serveHub({ ledgers: TWO });
        renderHub(HubPhone);
        await screen.findByText('Ledger A');

        const region = screen.getByRole('region', { name: 'Manage ledgers' });
        const buttons = ACTIONS.map((name) => within(region).getByRole('button', { name }));
        for (const button of buttons) {
            expect(button).toHaveClass('h-control-48px', 'w-full');
            // The desktop's 16px icon (the desktop page draws size-icon-md with the same margin).
            expect(button.querySelector('svg')).toHaveClass('size-icon-md', 'mr-1');
        }
        // One column, in the desktop's order.
        const column = buttons[0]!.parentElement!;
        expect(column).toHaveClass('flex-col');
        expect([...column.children]).toEqual(buttons);
        expect(buttons[1]!.querySelector('svg.lucide-flask-conical')).not.toBeNull();
    });

    it('opens the import page from Import from Moneydance', async () => {
        serveHub({ ledgers: TWO });
        const { router } = renderHub(HubPhone);
        const user = userEvent.setup();

        await user.click(await screen.findByRole('button', { name: 'Import from Moneydance' }));

        expect(await screen.findByText('at /imports/moneydance')).toBeInTheDocument();
        expect(router.state.location.pathname).toBe('/imports/moneydance');
    });
});

describe('the ledger list', () => {
    it('counts the ledgers and draws a 56px link row for each, with its role in the desktop\'s caps caption', async () => {
        serveHub({
            ledgers: [...TWO, ledger(LEDGER_C, 'Ledger C', 'editor')],
            attention: [{ ledgerId: LEDGER_A, severity: 'critical', count: 2 }],
        });
        renderHub(HubPhone);

        expect(await screen.findByRole('heading', { level: 2 })).toHaveTextContent('3 ledgers');
        const list = screen.getByRole('list', { name: 'Ledgers' });
        const rows = within(list).getAllByRole('link');
        expect(rows).toHaveLength(3);
        for (const row of rows) expect(row).toHaveClass('min-h-fixed-56px');
        expect(rows[0]).toHaveAttribute('href', `/ledgers/${LEDGER_A}`);
        expect(within(rows[0]!).getByText('Ledger A')).toBeInTheDocument();
        expect(rows.map((r) => within(r).getByText(/^(owner|viewer|editor)$/).textContent)).toEqual(['owner', 'viewer', 'editor']);
        expect(within(rows[0]!).getByText('owner')).toHaveClass('uppercase');
        expect(within(rows[0]!).getByText('owner').querySelector('svg')).toBeNull();
        // The building icon leads the name, at the desktop's 16px and gap, so a ledger's name stands where
        // a Demo build's does.
        const icon = rows[0]!.querySelector('svg.lucide-building-2, svg.lucide-building2')!;
        expect(icon).toHaveClass('size-icon-md');
        expect(icon.parentElement).toHaveClass('gap-2');
    });

    it('says one ledger in the singular', async () => {
        serveHub({ ledgers: [ledger(LEDGER_A, 'Ledger A')] });
        renderHub(HubPhone);
        expect(await screen.findByRole('heading', { level: 2 })).toHaveTextContent('1 ledger');
        expect(screen.getByRole('heading', { level: 2 }).textContent).not.toMatch(/ledgers/);
    });

    it('draws the attention count with the ledger\'s name as its context, on that ledger only', async () => {
        serveHub({
            ledgers: TWO,
            attention: [{ ledgerId: LEDGER_A, severity: 'critical', count: 2 }],
        });
        renderHub(HubPhone);

        const [first, second] = within(await screen.findByRole('list', { name: 'Ledgers' })).getAllByRole('link');
        expect(await within(first!).findByText('Ledger A needs attention: 2 critical problems outstanding')).toBeInTheDocument();
        expect(within(first!).getByText('2')).toBeInTheDocument();
        expect(within(second!).queryByText(/needs attention/)).toBeNull();
    });

    it('opens a ledger\'s Overview on a tap', async () => {
        serveHub({ ledgers: TWO });
        const { router } = renderHub(HubPhone);
        const user = userEvent.setup();

        await user.click(await screen.findByRole('link', { name: /Ledger B/ }));

        await waitFor(() => expect(router.state.location.pathname).toBe(`/ledgers/${LEDGER_B}`));
    });

    it('says the read failed in the desktop\'s panel, under the same title bar and actions', async () => {
        serveHub({ ledgers: 'failed' });
        renderHub(HubPhone);

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent('Could not load your ledgers. Try reloading Coffer.');
        // At the phone's reading size, in a tighter panel than the desktop's.
        expect(alert).toHaveClass('text-base');
        expect(alert.parentElement).toHaveClass('px-3', 'py-3');
        expect(screen.getByRole('heading', { level: 1, name: 'Manage ledgers' })).toBeInTheDocument();
        for (const name of ACTIONS) expect(screen.getByRole('button', { name })).toBeInTheDocument();
        expect(screen.queryByRole('list', { name: 'Ledgers' })).toBeNull();
    });

    it('prints Loading… until the list arrives', async () => {
        let release: (list: typeof TWO) => void = () => {};
        serveHub({ ledgers: new Promise((resolve) => { release = resolve; }) });
        renderHub(HubPhone);

        expect(await screen.findByText('Loading…')).toBeInTheDocument();
        expect(screen.queryByRole('list', { name: 'Ledgers' })).toBeNull();
        release(TWO);
        await screen.findByText('Ledger A');
        expect(screen.queryByText('Loading…')).toBeNull();
    });
});

describe('the empty hub', () => {
    it('stacks the two desktop cards full width, keeps Import above, and each card does what its button does', async () => {
        const stub = serveHub({ ledgers: [] });
        renderHub(HubPhone);
        const user = userEvent.setup();

        expect(await screen.findByText("You don't have any ledgers yet.")).toBeInTheDocument();
        expect(screen.getByText('Start your own, or add a Demo to look around first.')).toBeInTheDocument();
        // The panel's own measure: 24px of padding, a 16px title and a 13px subtitle.
        const title = screen.getByText("You don't have any ledgers yet.");
        expect(title).toHaveClass('text-base', 'font-medium');
        expect(title.parentElement).toHaveClass('py-6');
        expect(screen.getByText('Start your own, or add a Demo to look around first.')).toHaveClass('text-[0.8125rem]');
        const newCard = screen.getByRole('button', { name: /^New ledger\s*An empty ledger for your own books, with the default categories\.$/ });
        const demoCard = screen.getByRole('button', {
            name: /^Add a Demo ledger\s*Five years of made-up household history, ending today\. Safe to explore and delete\.$/,
        });
        // One column, full width, each at least a thumb tall.
        expect(newCard.parentElement).toHaveClass('flex-col');
        for (const card of [newCard, demoCard]) expect(card).toHaveClass('w-full', 'min-h-control-44px');
        expect(screen.getByRole('button', { name: 'Import from Moneydance' })).toBeInTheDocument();

        await user.click(newCard);
        expect(await screen.findByRole('dialog', { name: 'Create a ledger' })).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

        await user.click(demoCard);
        await waitFor(() => expect(stub.callsTo('POST', /^\/api\/ledgers\/demo$/)).toHaveLength(1));
    });
});

describe('the Demo ledger', () => {
    it('shows a running build as a preparing row with the step and the 8px bar, after the ledgers', async () => {
        serveHub({ ledgers: TWO, job: demoJob() });
        renderHub(HubPhone);

        const status = await screen.findByRole('status');
        expect(status).toHaveTextContent('Step 2 of 5 — Adding accounts');
        const row = status.closest('li')!;
        expect(within(row).getByText('Demo')).toBeInTheDocument();
        expect(within(row).getByText('Preparing')).toBeInTheDocument();
        expect(within(row).queryByRole('link')).toBeNull();
        expect(row.querySelector('.h-fixed-8px')).not.toBeNull();
        expect(row.querySelector('.bg-accent')).toHaveStyle({ width: '40%' });
        // After the ledger rows, and not counted among them.
        const items = within(screen.getByRole('list', { name: 'Ledgers' })).getAllByRole('listitem');
        expect(items.at(-1)).toBe(row);
        expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('2 ledgers');
    });

    it('shows a failed build with the server\'s sentence and Try again at 48px, which starts it again', async () => {
        const stub = serveHub({
            ledgers: TWO,
            job: demoJob({
                state: 'failed', stepNumber: 5, stepLabel: null,
                error: 'Building Demo failed and nothing was kept. Try again, or check the server logs.',
            }),
        });
        renderHub(HubPhone);
        const user = userEvent.setup();

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent('Building Demo failed and nothing was kept. Try again, or check the server logs.');
        const retry = within(alert.closest('li')!).getByRole('button', { name: 'Try again' });
        expect(retry).toHaveClass('h-control-48px');

        await user.click(retry);
        await waitFor(() => expect(stub.callsTo('POST', /^\/api\/ledgers\/demo$/)).toHaveLength(1));
        expect(await screen.findByRole('status')).toHaveTextContent('Step 2 of 5 — Adding accounts');
    });

    it('says a Demo refusal that named no build as an alert under the actions, with no row', async () => {
        serveHub({
            ledgers: TWO,
            startDemo: () => problem(422, 'Another import is running.', 'import-already-running'),
        });
        renderHub(HubPhone);
        const user = userEvent.setup();

        await user.click(await screen.findByRole('button', { name: 'Demo ledger' }));

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent('Another import is running.');
        expect(alert.closest('li')).toBeNull();
        expect(within(screen.getByRole('list', { name: 'Ledgers' })).getAllByRole('listitem')).toHaveLength(2);
    });

    it('holds the Demo button while the start is in flight, and sends one request however often it is pressed', async () => {
        let release: (value: unknown) => void = () => {};
        const held = new Promise((resolve) => { release = resolve; });
        const stub = serveHub({ ledgers: TWO, startDemo: () => held });
        renderHub(HubPhone);
        const user = userEvent.setup();

        const button = await screen.findByRole('button', { name: 'Demo ledger' });
        await user.click(button);
        await user.click(button);
        await waitFor(() => expect(button).toHaveAttribute('aria-busy', 'true'));
        expect(stub.callsTo('POST', /^\/api\/ledgers\/demo$/)).toHaveLength(1);

        release(demoJob());
        await screen.findByRole('status');
    });
});

describe('the examples-missing warning', () => {
    // The desktop draws it under a ledger whose `demoExamplesMissing` names something, and for no other.
    // The phone must draw it under exactly those rows, in the same words: the condition is the desktop's.
    const cases: Array<[string, readonly string[] | null | undefined]> = [
        ['one example missing', ['budget targets']],
        ['several examples missing', ['saved reports', 'the Home layout']],
        ['an empty list', []],
        ['null', null],
        ['absent', undefined],
    ];

    async function warnings(draw: () => ReturnType<typeof renderHub>, missing: readonly string[] | null | undefined) {
        serveHub({
            ledgers: [
                ledger(LEDGER_A, 'Household'),
                ledger(LEDGER_B, 'Demo 2', 'owner', missing === undefined ? {} : { demoExamplesMissing: missing }),
            ],
        });
        draw();
        await screen.findByText('Demo 2');
        const found = screen.queryAllByRole('status').map((s) => ({
            text: s.textContent,
            row: s.closest('a')?.getAttribute('href'),
        }));
        cleanup();
        return found;
    }

    it.each(cases)('appears under the Demo row exactly when the desktop draws it, in its words (%s)', async (_name, missing) => {
        const onDesktop = await warnings(() => renderHub(LandingPage), missing);
        const onPhone = await warnings(() => renderHub(HubPhone), missing);

        expect(onPhone).toEqual(onDesktop);
        if (missing === undefined || missing === null || missing.length === 0) {
            expect(onPhone).toEqual([]);
        } else {
            expect(onPhone).toEqual([{ text: demoExamplesMissingText(missing), row: `/ledgers/${LEDGER_B}` }]);
        }
    });

    it('is 13px, in the warning colour, inside its row\'s link and under it, and the ledger still counts', async () => {
        serveHub({
            ledgers: [ledger(LEDGER_A, 'Household'), ledger(LEDGER_B, 'Demo 2', 'owner', { demoExamplesMissing: ['budget targets'] })],
        });
        renderHub(HubPhone);

        const warning = await screen.findByRole('status');
        expect(warning).toHaveClass('text-[0.8125rem]', 'text-state-warning', 'w-full');
        const link = warning.closest('a')!;
        expect(link).toHaveAttribute('href', `/ledgers/${LEDGER_B}`);
        expect(link).toHaveClass('flex-wrap');
        // The row's own line comes first, the warning after it.
        expect(link.firstElementChild).not.toBe(warning);
        expect(link.lastElementChild).toBe(warning);
        expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('2 ledgers');
    });
});
