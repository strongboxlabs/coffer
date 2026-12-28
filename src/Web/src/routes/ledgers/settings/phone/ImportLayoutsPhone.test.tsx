import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem } from '@/lib/annotations/fetchStub';

import {
    LAYOUTS, ROUTES, YAML_A, installRestHarness, layout, renderSection, roleSettled, serveRest, writes, type Role,
} from './settingsRestFixtures';

// Settings, Import layouts on a phone (ADR-0135 D1): the desktop panel's other drawing over
// `useImportLayouts`. What is drawn and who is offered what are held here; the writes are held equal to the
// desktop's in `ImportLayoutsPhone.contract.test.tsx`. No money is written. Every name is synthetic.

installRestHarness();

afterEach(() => { cleanup(); });

async function open(role: Role = 'owner', layouts = LAYOUTS) {
    const stub = serveRest({ role, layouts });
    const { queryClient } = renderSection('phone', 'layouts');
    await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
    await roleSettled(queryClient);
    return stub;
}

const rowButton = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}`) });

describe('what the section draws', () => {
    it('says what a layout is, and lists each by name with the date it was updated', async () => {
        await open();

        expect(screen.getByRole('group', { name: 'Import layouts' })).toBeInTheDocument();
        expect(screen.getByText(/How a delimited file from one institution is read/)).toBeInTheDocument();
        expect(screen.getByText('Layout A')).toBeInTheDocument();
        expect(screen.getByText('Layout B')).toBeInTheDocument();
        expect(screen.getAllByText(/^Updated /)).toHaveLength(2);
        expect(rowButton('Layout A')).toHaveAttribute('aria-haspopup', 'dialog');
    });

    it('offers no way to add one: a layout is saved from an import', async () => {
        await open();

        expect(screen.getByText('Layout A')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /^(add|new|create)/i })).toBeNull();
    });

    it('tells an owner or editor how a layout is saved, and a viewer only that there is none', async () => {
        await open('owner', []);
        expect(screen.getByText(/None saved yet\. Import a CSV and choose “Save as…”/)).toBeInTheDocument();
        cleanup();

        await open('viewer', []);
        expect(screen.getByText('None saved yet.')).toBeInTheDocument();
        expect(screen.queryByText(/Save as…/)).toBeNull();
    });

    it('says the layouts could not be loaded, with the server\'s words, and not that there are none', async () => {
        serveRest({ role: 'owner' }).on('GET', ROUTES.layouts, problem(500, 'Layouts are down.'));
        renderSection('phone', 'layouts');

        expect(await screen.findByText('Layouts are down.')).toBeInTheDocument();
        expect(screen.queryByText(/None saved yet/)).toBeNull();
    });
});

describe('what a row opens', () => {
    it('an owner or editor has Show document, Rename and Delete, and opening the sheet sends nothing', async () => {
        for (const role of ['owner', 'editor'] as const) {
            const user = userEvent.setup();
            const stub = await open(role);

            await user.click(rowButton('Layout A'));

            const sheet = await screen.findByRole('dialog', { name: 'Layout A' });
            expect(within(sheet).getByRole('button', { name: 'Show document' })).toBeInTheDocument();
            expect(within(sheet).getByRole('button', { name: 'Rename' })).toBeInTheDocument();
            expect(within(sheet).getByRole('button', { name: 'Delete' })).toBeInTheDocument();
            expect(writes(stub)).toEqual([]);
            cleanup();
        }
    });

    it('a viewer has Show document and nothing that writes', async () => {
        const user = userEvent.setup();
        await open('viewer');

        await user.click(rowButton('Layout A'));

        const sheet = await screen.findByRole('dialog', { name: 'Layout A' });
        expect(within(sheet).getByRole('button', { name: 'Show document' })).toBeInTheDocument();
        expect(within(sheet).queryByRole('button', { name: 'Rename' })).toBeNull();
        expect(within(sheet).queryByRole('button', { name: 'Delete' })).toBeNull();
    });

    it.each(['owner', 'viewer'] as const)('Show document draws the stored document verbatim, for %s', async (role) => {
        const user = userEvent.setup();
        await open(role);

        await user.click(rowButton('Layout A'));
        await user.click(within(await screen.findByRole('dialog', { name: 'Layout A' })).getByRole('button', { name: 'Show document' }));

        const sheet = await screen.findByRole('dialog', { name: 'Layout A' });
        const block = await within(sheet).findByLabelText('Layout A document');
        expect(block.textContent).toBe(YAML_A);
    });

    it('Show document opens the document of the row that was tapped', async () => {
        const user = userEvent.setup();
        await open();

        await user.click(rowButton('Layout B'));
        await user.click(within(await screen.findByRole('dialog', { name: 'Layout B' })).getByRole('button', { name: 'Show document' }));

        const block = await screen.findByLabelText('Layout B document');
        expect(block.textContent).toContain('name: Layout B');
        expect(block.textContent).not.toContain('name: Layout A');
    });
});

describe('Rename and Delete', () => {
    it('Rename opens the shared name dialog on the layout\'s name, and a name another layout has is refused in any case', async () => {
        const user = userEvent.setup();
        const stub = await open();

        await user.click(rowButton('Layout A'));
        await user.click(within(await screen.findByRole('dialog', { name: 'Layout A' })).getByRole('button', { name: 'Rename' }));
        const dialog = await screen.findByRole('dialog', { name: 'Rename layout' });
        const field = within(dialog).getByLabelText('Name') as HTMLInputElement;
        expect(field.value).toBe('Layout A');

        await user.clear(field);
        await user.type(field, 'LAYOUT b');
        await user.click(within(dialog).getByRole('button', { name: 'Rename' }));

        expect(await within(dialog).findByText('A layout is already called that.')).toBeInTheDocument();
        expect(writes(stub)).toEqual([]);
    });

    it('Delete asks first, in the desktop\'s words, and a refusal is said in the question', async () => {
        const user = userEvent.setup();
        const stub = await open();
        stub.on('DELETE', ROUTES.layoutOne, problem(409, 'That layout is in use.'));

        await user.click(rowButton('Layout A'));
        await user.click(within(await screen.findByRole('dialog', { name: 'Layout A' })).getByRole('button', { name: 'Delete' }));
        const ask = await screen.findByRole('dialog', { name: 'Delete “Layout A”?' });
        expect(within(ask).getByText(/This removes the saved layout only\. Transactions already imported/)).toBeInTheDocument();
        expect(writes(stub)).toEqual([]);

        await user.click(within(ask).getByRole('button', { name: 'Delete' }));

        expect(await within(ask).findByText('That layout is in use.')).toBeInTheDocument();
    });

    it('a layout that is deleted leaves the list when it is read again', async () => {
        const user = userEvent.setup();
        const stub = serveRest({ role: 'owner' });
        const remaining = [layout('l2', 'Layout B')];
        renderSection('phone', 'layouts');
        await screen.findByText('Layout A');

        await user.click(rowButton('Layout A'));
        await user.click(within(await screen.findByRole('dialog', { name: 'Layout A' })).getByRole('button', { name: 'Delete' }));
        stub.on('GET', ROUTES.layouts, remaining);
        await user.click(within(await screen.findByRole('dialog', { name: 'Delete “Layout A”?' })).getByRole('button', { name: 'Delete' }));

        await waitFor(() => expect(screen.queryByText('Layout A')).toBeNull());
        expect(screen.getByText('Layout B')).toBeInTheDocument();
    });
});
