import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem } from '@/lib/annotations/fetchStub';

import { collected, keptByClient } from '../../system/keptByClientTestKit';
import {
    ROUTES, installRestHarness, renderSection, serveRest,
} from './phone/settingsRestFixtures';

// Where the URL of a ledger's notification target may live (ADR-0135, defects fixed in the same change).
// The URL is a credential, stored encrypted and never shown again, and it is what the add
// request carries. A mutation keeps what it was called with for its garbage time after nothing observes it,
// and for as long as something does, so a finished add has to leave no copy in the client, on the desktop's
// inline form and on the phone's sheet. The URL below is synthetic.

installRestHarness();

const URL_TYPED = 'https://hook.invalid/token-AAAA1111';

afterEach(async () => { await collected(); });

async function typeOnDesktop(user: ReturnType<typeof userEvent.setup>) {
    await screen.findByRole('option', { name: /Message provider A/ });
    await user.selectOptions(screen.getByLabelText(/^Provider/), 'webhook');
    await user.type(screen.getByLabelText(/^URL/), URL_TYPED);
    await user.click(screen.getByRole('button', { name: 'Add target' }));
}

async function typeOnPhone(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole('button', { name: 'Add a target' }));
    const form = await screen.findByRole('dialog', { name: 'Add a target' });
    await user.click(within(form).getByRole('button', { name: /^Provider/ }));
    const picker = await screen.findByRole('dialog', { name: 'Provider' });
    await user.click(within(picker).getByRole('button', { name: 'Message provider A' }));
    await user.type(within(form).getByLabelText(/^URL/), URL_TYPED);
    await user.click(within(form).getByRole('button', { name: 'Add target' }));
    return form;
}

describe('a ledger notification target URL, where it lives', () => {
    it('is in no mutation of the client once the desktop form has added it', async () => {
        const stub = serveRest({ role: 'owner' });
        const { queryClient } = renderSection('desktop', 'notifications');
        const user = userEvent.setup();
        await typeOnDesktop(user);
        await waitFor(() => expect(stub.callsTo('POST', ROUTES.subscribers)).toHaveLength(1));
        await waitFor(() => expect(screen.getByLabelText(/^URL/)).toHaveValue(''));
        await collected();

        expect(keptByClient(queryClient)).not.toContain(URL_TYPED);
    });

    it('is in no mutation of the client once the desktop form, holding a refused add, is left', async () => {
        serveRest({ role: 'owner' }).on('POST', ROUTES.subscribers, problem(422, 'That URL was refused.'));
        const { queryClient, unmount } = renderSection('desktop', 'notifications');
        const user = userEvent.setup();
        await typeOnDesktop(user);
        expect(await screen.findByText('That URL was refused.')).toBeInTheDocument();

        unmount();
        await collected();

        expect(keptByClient(queryClient)).not.toContain(URL_TYPED);
    });

    it('is in no mutation of the client once the phone sheet has added it', async () => {
        const stub = serveRest({ role: 'owner' });
        const { queryClient } = renderSection('phone', 'notifications');
        const user = userEvent.setup();
        await typeOnPhone(user);
        await waitFor(() => expect(stub.callsTo('POST', ROUTES.subscribers)).toHaveLength(1));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add a target' })).toBeNull());
        await collected();

        expect(keptByClient(queryClient)).not.toContain(URL_TYPED);
    });

    it('is in no mutation of the client once the phone sheet is closed after a refused add', async () => {
        serveRest({ role: 'owner' }).on('POST', ROUTES.subscribers, problem(422, 'That URL was refused.'));
        const { queryClient } = renderSection('phone', 'notifications');
        const user = userEvent.setup();
        const form = await typeOnPhone(user);
        expect(await within(form).findByRole('alert')).toHaveTextContent('That URL was refused.');

        await user.click(within(form).getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add a target' })).toBeNull());
        await collected();

        expect(keptByClient(queryClient)).not.toContain(URL_TYPED);
    });
});
