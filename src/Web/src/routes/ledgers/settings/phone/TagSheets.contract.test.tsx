import { describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem, type FetchStub, type StubbedCall } from '@/lib/annotations/fetchStub';

import { ROUTES, installTagsHarness, renderTags, serveTags, currentStub, type Layout } from './tagsPhoneTestKit';

/**
 * The tag flows' write contract, mocked at `fetch` (ADR-0135, the phone Tags tab): every flow is run on
 * the desktop's dialogs and on the phone's sheets over the same stub, and the requests each sent (method,
 * URL, the `If-Match` version and the body) are held equal. The sheets read the desktop's own hooks, so
 * this is the proof that a tag is written one way whichever layout draws the form.
 *
 * No money is written here: tags carry a name and a colour. So the boundary matrix does not apply, and
 * what is held is body equality plus the rules a body carries: the colour goes only when it changed, a
 * name that did not change is not sent, and a name is cut at 64. Every name is synthetic.
 */

installTagsHarness();

interface Sent {
    method: string;
    path: string;
    ifMatch: string | null;
    body: unknown;
}

/** Every write the stub saw, in order. */
function writes(stub: FetchStub): Sent[] {
    return stub.calls
        .filter((c) => c.method !== 'GET')
        .map((c) => ({ method: c.method, path: c.path, ifMatch: c.headers.get('If-Match'), body: c.body }));
}

type User = ReturnType<typeof userEvent.setup>;

/** The Tags tab is drawn, the reader's role read and the first tag shown. */
async function settled(layout: Layout) {
    if (layout === 'desktop') {
        await screen.findByRole('link', { name: 'household' });
    } else {
        await screen.findByRole('button', { name: 'household' });
    }
    await screen.findByRole('button', { name: /^New tag/ });
}

/** Opens a row's actions and takes one item. The desktop's is a menu; the phone's is a sheet. */
async function chooseAction(user: User, layout: Layout, tagName: string, item: string) {
    await user.click(await screen.findByRole('button', { name: `Actions for ${tagName}` }));
    if (layout === 'desktop') {
        await user.click(await screen.findByRole('menuitem', { name: new RegExp(`^${item}`) }));
    } else {
        const sheet = await screen.findByRole('dialog', { name: tagName });
        await user.click(within(sheet).getByRole('button', { name: new RegExp(`^${item}`) }));
    }
}

async function fillName(user: User, dialog: HTMLElement, text: string) {
    const field = within(dialog).getByLabelText('Name');
    await user.clear(field);
    await user.type(field, text);
}

async function newTag(user: User) {
    await user.click(screen.getByRole('button', { name: /^New tag/ }));
    return screen.findByRole('dialog', { name: 'New tag' });
}

async function editTag(user: User, layout: Layout, name: string) {
    await chooseAction(user, layout, name, 'Edit…');
    return screen.findByRole('dialog', { name: 'Edit tag' });
}

/** Chooses the merge target: the desktop's is a native select, the phone's a picker row and a list. */
async function chooseTarget(user: User, layout: Layout, dialog: HTMLElement, target: string) {
    if (layout === 'desktop') {
        await user.selectOptions(within(dialog).getByLabelText('Merge into'), target);
    } else {
        await user.click(within(dialog).getByRole('button', { name: /^Merge into/ }));
        const picker = await screen.findByRole('dialog', { name: 'Merge into' });
        await user.click(within(picker).getByRole('button', { name: target }));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Merge into' })).toBeNull());
    }
}

interface Flow {
    name: string;
    /** How many writes it sends. */
    sends: number;
    run: (user: User, layout: Layout) => Promise<void>;
}

const FLOWS: Flow[] = [
    {
        name: 'create a tag with no colour',
        sends: 1,
        run: async (user) => {
            const dialog = await newTag(user);
            await fillName(user, dialog, 'tools');
            await user.click(within(dialog).getByRole('button', { name: 'Create' }));
        },
    },
    {
        name: 'create a coloured tag',
        sends: 1,
        run: async (user) => {
            const dialog = await newTag(user);
            await fillName(user, dialog, 'tools');
            await user.click(within(dialog).getByRole('button', { name: 'Colour #3b82f6' }));
            await user.click(within(dialog).getByRole('button', { name: 'Create' }));
        },
    },
    {
        name: 'create a tag whose name is longer than 64, cut at 64',
        sends: 1,
        run: async (user) => {
            const dialog = await newTag(user);
            await fillName(user, dialog, 'n'.repeat(70));
            await user.click(within(dialog).getByRole('button', { name: 'Create' }));
        },
    },
    {
        name: 'create a tag with a blank name, refused before sending',
        sends: 0,
        run: async (user) => {
            const dialog = await newTag(user);
            await fillName(user, dialog, '   ');
            await user.click(within(dialog).getByRole('button', { name: 'Create' }));
            expect(await within(dialog).findByRole('alert')).toHaveTextContent('Name is required.');
        },
    },
    {
        name: 'rename a tag: the name only',
        sends: 1,
        run: async (user, layout) => {
            const dialog = await editTag(user, layout, 'weekly');
            await fillName(user, dialog, 'fortnightly');
            await user.click(within(dialog).getByRole('button', { name: 'Save' }));
        },
    },
    {
        name: 'recolour a tag: the colour only',
        sends: 1,
        run: async (user, layout) => {
            const dialog = await editTag(user, layout, 'weekly');
            await user.click(within(dialog).getByRole('button', { name: 'Colour #ef4444' }));
            await user.click(within(dialog).getByRole('button', { name: 'Save' }));
        },
    },
    {
        name: 'recolour a tag to the colour it already has: nothing is sent',
        sends: 0,
        run: async (user, layout) => {
            const dialog = await editTag(user, layout, 'weekly');
            await user.click(within(dialog).getByRole('button', { name: 'Colour #64748b' }));
            await user.click(within(dialog).getByRole('button', { name: 'Save' }));
            await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit tag' })).toBeNull());
        },
    },
    {
        name: 'rename and recolour a tag together',
        sends: 1,
        run: async (user, layout) => {
            const dialog = await editTag(user, layout, 'weekly');
            await fillName(user, dialog, 'fortnightly');
            await user.click(within(dialog).getByRole('button', { name: 'Colour #ef4444' }));
            await user.click(within(dialog).getByRole('button', { name: 'Save' }));
        },
    },
    {
        name: 'save an edit that changed nothing: nothing is sent',
        sends: 0,
        run: async (user, layout) => {
            const dialog = await editTag(user, layout, 'weekly');
            await user.click(within(dialog).getByRole('button', { name: 'Save' }));
            await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit tag' })).toBeNull());
        },
    },
    {
        name: 'merge a tag into another',
        sends: 1,
        run: async (user, layout) => {
            await chooseAction(user, layout, 'weekly', 'Merge…');
            const dialog = await screen.findByRole('dialog', { name: 'Merge “weekly”' });
            await chooseTarget(user, layout, dialog, 'household');
            await user.click(within(dialog).getByRole('button', { name: 'Merge' }));
        },
    },
    {
        name: 'rename onto a taken name, then merge into the tag that has it',
        sends: 2,
        run: async (user, layout) => {
            const dialog = await editTag(user, layout, 'weekly');
            await fillName(user, dialog, 'Household');
            await user.click(within(dialog).getByRole('button', { name: 'Save' }));
            await user.click(await within(dialog).findByRole('button', { name: 'Merge “weekly” into “household” instead…' }));
            const merge = await screen.findByRole('dialog', { name: 'Merge “weekly”' });
            await user.click(within(merge).getByRole('button', { name: 'Merge' }));
        },
    },
    {
        name: 'delete a tag',
        sends: 1,
        run: async (user, layout) => {
            await chooseAction(user, layout, 'weekly', 'Delete');
            const dialog = await screen.findByRole('dialog', { name: 'Delete “weekly”?' });
            await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
        },
    },
    {
        name: 'remove the unused tags',
        sends: 1,
        run: async (user) => {
            await user.click(screen.getByRole('button', { name: 'Remove 2 unused' }));
        },
    },
];

describe('the tag flows send the same requests on both layouts', () => {
    it.each(FLOWS)('$name', async ({ sends, run }) => {
        const stub = serveTags();
        stub
            .on('POST', ROUTES.tags, (call: StubbedCall) => ({
                id: 'new', name: (call.body as { name: string }).name, color: null, version: 1, usageCount: 0, transactionCount: 0,
            }))
            .on('PATCH', ROUTES.tag, (call: StubbedCall) => {
                const name = (call.body as { name?: string }).name;
                return name?.toLowerCase() === 'household'
                    ? problem(422, 'A tag with that name exists.', 'tag-name-exists')
                    : undefined;
            })
            .on('POST', ROUTES.tagMerge, { transactionsRepointed: 6, savedReportsRepointed: 0 })
            .on('DELETE', ROUTES.tagUnused, { tagsRemoved: 2 })
            .on('DELETE', ROUTES.tag, undefined);

        const sent: Record<Layout, Sent[]> = { desktop: [], phone: [] };
        for (const layout of ['desktop', 'phone'] as const) {
            renderTags(layout);
            await settled(layout);
            await run(userEvent.setup(), layout);
            // Let a request the last press started reach the stub before it is read.
            await waitFor(() => expect(writes(currentStub())).toHaveLength(sends));
            await new Promise((resolve) => setTimeout(resolve, 20));
            sent[layout] = writes(currentStub());
            cleanup();
            currentStub().calls.splice(0);
        }

        expect(sent.desktop).toHaveLength(sends);
        expect(sent.phone).toEqual(sent.desktop);
    });
});

describe('what the bodies carry', () => {
    it.each(['desktop', 'phone'] as const)('%s: a rename sends the tag\'s version and the new name alone', async (layout) => {
        const stub = serveTags();
        stub.on('PATCH', ROUTES.tag, undefined);
        const user = userEvent.setup();
        renderTags(layout);
        await settled(layout);

        const dialog = await editTag(user, layout, 'weekly');
        await fillName(user, dialog, 'fortnightly');
        await user.click(within(dialog).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(stub.callsTo('PATCH', ROUTES.tag)).toHaveLength(1));
        expect(stub.callsTo('PATCH', ROUTES.tag)[0]!.body).toEqual({ version: 2, name: 'fortnightly' });
    });

    it.each(['desktop', 'phone'] as const)('%s: a create with a colour sends both, and one without sends the name alone', async (layout) => {
        const stub = serveTags();
        stub.on('POST', ROUTES.tags, { id: 'new', name: 'x', color: null, version: 1, usageCount: 0, transactionCount: 0 });
        const user = userEvent.setup();
        renderTags(layout);
        await settled(layout);

        const first = await newTag(user);
        await fillName(user, first, 'tools');
        await user.click(within(first).getByRole('button', { name: 'Colour #3b82f6' }));
        await user.click(within(first).getByRole('button', { name: 'Create' }));
        await waitFor(() => expect(stub.callsTo('POST', ROUTES.tags)).toHaveLength(1));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New tag' })).toBeNull());

        const second = await newTag(user);
        await fillName(user, second, 'garden');
        await user.click(within(second).getByRole('button', { name: 'Create' }));
        await waitFor(() => expect(stub.callsTo('POST', ROUTES.tags)).toHaveLength(2));

        expect(stub.callsTo('POST', ROUTES.tags).map((c) => c.body)).toEqual([
            { name: 'tools', color: '#3b82f6' },
            { name: 'garden' },
        ]);
    });

    it.each(['desktop', 'phone'] as const)('%s: a merge names the target and the source\'s version', async (layout) => {
        const stub = serveTags();
        stub.on('POST', ROUTES.tagMerge, { transactionsRepointed: 6, savedReportsRepointed: 0 });
        const user = userEvent.setup();
        renderTags(layout);
        await settled(layout);

        await chooseAction(user, layout, 'weekly', 'Merge…');
        const dialog = await screen.findByRole('dialog', { name: 'Merge “weekly”' });
        await chooseTarget(user, layout, dialog, 'gifts');
        await user.click(within(dialog).getByRole('button', { name: 'Merge' }));

        await waitFor(() => expect(stub.callsTo('POST', ROUTES.tagMerge)).toHaveLength(1));
        const call = stub.callsTo('POST', ROUTES.tagMerge)[0]!;
        expect(call.path).toMatch(/\/tags\/t2\/merge$/);
        expect(call.body).toEqual({ intoTagId: 't3', version: 2 });
    });

    it.each(['desktop', 'phone'] as const)('%s: a refused name reads the same and leaves the form open', async (layout) => {
        const stub = serveTags();
        stub.on('POST', ROUTES.tags, problem(422, 'A tag with that name exists.', 'tag-name-exists'));
        const user = userEvent.setup();
        renderTags(layout);
        await settled(layout);

        const dialog = await newTag(user);
        await fillName(user, dialog, 'weekly');
        await user.click(within(dialog).getByRole('button', { name: 'Create' }));

        expect(await within(dialog).findByRole('alert')).toHaveTextContent('A tag named “weekly” already exists.');
        expect(screen.getByRole('dialog', { name: 'New tag' })).toBeInTheDocument();
    });
});
