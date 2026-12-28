import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import {
    installRemindersHarness, renderReminders, serve, series, settledPhone,
} from './remindersPhoneTestKit';

installRemindersHarness();

/**
 * The phone Reminders page's frame (ADR-0134 D7 and D2 (amendments)): the Menu bar, the auto-post
 * card above the Upcoming | List control on both tabs, and the viewer's page. Mocked at fetch.
 */

const before = (a: HTMLElement, b: HTMLElement) =>
    Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe('the phone Reminders page frame', () => {
    it('is titled Reminders with a 44px Menu button in place of the back chevron', async () => {
        serve();
        renderReminders('phone');
        await settledPhone();

        const menu = screen.getByRole('button', { name: 'Menu' });
        expect(menu).toHaveClass('size-control-44px');
        expect(screen.queryByRole('link', { name: 'Back' })).toBeNull();
        // The bar has nothing else to offer: no Select, no More.
        expect(screen.queryByRole('button', { name: 'Select' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
    });

    it('opens the Go to sheet from the Menu button', async () => {
        serve();
        renderReminders('phone');
        await settledPhone();

        await userEvent.click(screen.getByRole('button', { name: 'Menu' }));

        expect(await screen.findByRole('dialog', { name: 'Go to' })).toBeInTheDocument();
    });

    it('puts the auto-post card above the Upcoming | List control, and the control above the panel', async () => {
        serve();
        renderReminders('phone');
        await settledPhone();

        const card = screen.getByText('Due reminders post automatically each day');
        const control = screen.getByRole('group', { name: 'Reminders views' });
        const month = await screen.findByRole('group', { name: 'Reminders in December 2026' });
        expect(before(card, control)).toBe(true);
        expect(before(control, month)).toBe(true);
    });

    it('draws the control as one full-width bar of 44px segments, Upcoming chosen first', async () => {
        serve();
        renderReminders('phone');
        await settledPhone();

        const control = screen.getByRole('group', { name: 'Reminders views' });
        expect(control).toHaveClass('w-full');
        const [upcoming, list] = within(control).getAllByRole('button');
        expect(upcoming).toHaveTextContent('Upcoming');
        expect(list).toHaveTextContent('List');
        expect(upcoming).toHaveAttribute('aria-pressed', 'true');
        expect(list).toHaveAttribute('aria-pressed', 'false');
        expect(upcoming).toHaveClass('h-control-44px');
        expect(list).toHaveClass('h-control-44px');
    });

    it('keeps the auto-post card on both tabs, where the desktop puts it', async () => {
        serve({ reminders: [series('series-1')] });
        renderReminders('phone');
        await settledPhone();

        await userEvent.click(screen.getByRole('button', { name: 'List' }));

        expect(await screen.findByRole('button', { name: 'Actions for Payee 1' })).toBeInTheDocument();
        const card = screen.getByText('Due reminders post automatically each day');
        const control = screen.getByRole('group', { name: 'Reminders views' });
        expect(before(card, control)).toBe(true);
        expect(screen.getByRole('button', { name: 'List' })).toHaveAttribute('aria-pressed', 'true');
    });

    it('reads only the tab on screen', async () => {
        const stub = serve({ reminders: [series('series-1')] });
        renderReminders('phone');
        await settledPhone();
        await screen.findByRole('group', { name: 'Reminders in December 2026' });

        expect(stub.callsTo('GET', /\/reminders$/)).toHaveLength(0);

        await userEvent.click(screen.getByRole('button', { name: 'List' }));
        await screen.findByRole('button', { name: 'Actions for Payee 1' });
        expect(stub.callsTo('GET', /\/reminders$/)).toHaveLength(1);
    });
});

describe('the auto-post card', () => {
    it('is the desktop card at touch size: the same words, a 48px time field, no switch and no Save', async () => {
        serve();
        renderReminders('phone');
        await settledPhone();

        expect(screen.getByText('Due reminders post automatically each day')).toBeInTheDocument();
        const time = await screen.findByLabelText('Daily run time');
        expect(time).toHaveClass('h-control-48px');
        expect(await screen.findByText(/only reminders that set their own Auto-post option/)).toHaveClass('text-[0.8125rem]');
        expect(screen.getByText(/^Next run:/)).toBeInTheDocument();
        expect(screen.getByText(/^Last succeeded/)).toBeInTheDocument();
        expect(screen.queryByRole('checkbox')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    });

    it('says what the desktop card says', async () => {
        serve();
        renderReminders('desktop');
        await screen.findByRole('heading', { level: 1, name: 'Reminders' });
        const desktopLabel = await screen.findByText('Due reminders post automatically each day');
        const desktopNote = (await screen.findByText(/only reminders that set their own Auto-post option/)).textContent;
        expect(desktopLabel).toBeInTheDocument();

        const { AUTO_POST_LABEL, AUTO_POST_NOTE } = await import('./AutoPostCard');
        expect(AUTO_POST_LABEL).toBe(desktopLabel.textContent);
        expect(desktopNote).toContain(AUTO_POST_NOTE);
    });

    it('is not drawn for a viewer, who also sees no switch or time field', async () => {
        serve({ role: 'viewer' });
        renderReminders('phone');
        await settledPhone('viewer');
        await screen.findByRole('group', { name: 'Reminders in December 2026' });

        expect(screen.queryByText('Due reminders post automatically each day')).toBeNull();
        expect(screen.queryByLabelText('Daily run time')).toBeNull();
        expect(screen.queryByRole('checkbox')).toBeNull();
    });
});
