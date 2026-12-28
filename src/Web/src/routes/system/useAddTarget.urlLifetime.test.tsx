import { afterEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { writeLayoutPreference } from '@/lib/layoutMode';

import { collected, keptByClient } from './keptByClientTestKit';
import { NotificationsPanel } from './NotificationsPanel';
import { SystemPhone } from './phone/SystemPhone';
import { renderSystem } from './phone/systemPhoneTestKit';

// Where the URL of a notification target may live (ADR-0135, defects fixed in the same change). The URL
// is a credential, stored encrypted and never shown again, and it is what the add
// request carries. A mutation keeps what it was called with for its garbage time after nothing
// observes it, and for as long as something does, so a finished add has to leave no copy in the
// client, on the desktop's inline form and on the phone's sheet. The URL below is synthetic.

const URL_TYPED = 'https://hook.invalid/token-AAAA1111';

const PROVIDERS = [
    { subscriberKey: 'webhook', displayName: 'Webhook', detectsAbsence: false, monitors: [] },
];

function answer(stub: FetchStub) {
    stub.on('GET', /^\/api\/admin\/notifications\/providers$/, PROVIDERS)
        .on('GET', /^\/api\/admin\/notifications\/subscribers$/, { subscribers: [], monitorCoverage: {} })
        .on('GET', /^\/api\/admin\/notifications\/events$/, [])
        .on('POST', /^\/api\/admin\/notifications\/subscribers$/, undefined);
}

afterEach(() => {
    writeLayoutPreference('auto');
});

describe('a notification target URL, where it lives', () => {
    it('is in no mutation of the client once the desktop form has added it', async () => {
        const stub = stubFetch();
        answer(stub);
        const queryClient = new QueryClient({
            defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
        });
        render(<QueryClientProvider client={queryClient}><NotificationsPanel /></QueryClientProvider>);
        const user = userEvent.setup();
        await screen.findByRole('option', { name: /Webhook/ });
        await user.selectOptions(screen.getByLabelText(/provider/i), 'webhook');
        await user.type(screen.getByLabelText(/URL/), URL_TYPED);
        await user.click(screen.getByRole('button', { name: /add target/i }));
        await waitFor(() => expect(stub.callsTo('POST', /subscribers$/)).toHaveLength(1));
        await waitFor(() => expect(screen.getByLabelText(/URL/)).toHaveValue(''));
        await collected();

        expect(keptByClient(queryClient)).not.toContain(URL_TYPED);
    });

    it('is in no mutation of the client once the desktop form, holding a refused add, is left', async () => {
        const stub = stubFetch();
        answer(stub);
        stub.on('POST', /^\/api\/admin\/notifications\/subscribers$/, problem(422, 'That URL was refused.'));
        const queryClient = new QueryClient({
            defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
        });
        const { unmount } = render(<QueryClientProvider client={queryClient}><NotificationsPanel /></QueryClientProvider>);
        const user = userEvent.setup();
        await screen.findByRole('option', { name: /Webhook/ });
        await user.selectOptions(screen.getByLabelText(/provider/i), 'webhook');
        await user.type(screen.getByLabelText(/URL/), URL_TYPED);
        await user.click(screen.getByRole('button', { name: /add target/i }));
        expect(await screen.findByText('That URL was refused.')).toBeInTheDocument();

        unmount();
        await collected();

        expect(keptByClient(queryClient)).not.toContain(URL_TYPED);
    });

    it('is in no mutation of the client once the phone sheet has added it', async () => {
        const user = userEvent.setup();
        const { stub, queryClient } = renderSystem({ entries: ['/system?tab=notifications'], component: SystemPhone });
        answer(stub);
        await user.click(await screen.findByRole('button', { name: 'Add a target' }));
        const form = await screen.findByRole('dialog', { name: 'Add a target' });
        await user.click(within(form).getByRole('button', { name: /^Provider/ }));
        const picker = await screen.findByRole('dialog', { name: 'Provider' });
        await user.click(within(picker).getByRole('button', { name: 'Webhook' }));
        await user.type(within(form).getByLabelText(/^URL/), URL_TYPED);
        await user.click(within(form).getByRole('button', { name: 'Add target' }));
        await waitFor(() => expect(stub.callsTo('POST', /subscribers$/)).toHaveLength(1));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add a target' })).toBeNull());
        await collected();

        expect(keptByClient(queryClient)).not.toContain(URL_TYPED);
    });

    it('is in no mutation of the client once the phone sheet is closed after a refused add', async () => {
        const user = userEvent.setup();
        const { stub, queryClient } = renderSystem({ entries: ['/system?tab=notifications'], component: SystemPhone });
        answer(stub);
        stub.on('POST', /^\/api\/admin\/notifications\/subscribers$/, problem(422, 'That URL was refused.'));
        await user.click(await screen.findByRole('button', { name: 'Add a target' }));
        const form = await screen.findByRole('dialog', { name: 'Add a target' });
        await user.click(within(form).getByRole('button', { name: /^Provider/ }));
        const picker = await screen.findByRole('dialog', { name: 'Provider' });
        await user.click(within(picker).getByRole('button', { name: 'Webhook' }));
        await user.type(within(form).getByLabelText(/^URL/), URL_TYPED);
        await user.click(within(form).getByRole('button', { name: 'Add target' }));
        expect(await within(form).findByRole('alert')).toHaveTextContent('That URL was refused.');

        await user.click(within(form).getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add a target' })).toBeNull());
        await collected();

        expect(keptByClient(queryClient)).not.toContain(URL_TYPED);
    });
});
