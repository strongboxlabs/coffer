import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem } from '@/lib/annotations/fetchStub';

import { ROUTES, installTagsHarness, renderTags, serveTags, tag } from './tagsPhoneTestKit';

/**
 * The phone Tags tab (ADR-0135, ADR-0111): the cards, what a tap and the kebab do, the floating pill
 * for those who can edit, Remove N unused, the states, and the flows as sheets. Mocked at `fetch`, so
 * the real client and the real hooks run; every name is synthetic. No money is written here (the
 * request bodies the flows send are held equal to the desktop's in TagSheets.contract.test.tsx).
 */

installTagsHarness();

/** The page once its title, its cards and the reader's role have all arrived. */
async function settled(role: 'owner' | 'editor' | 'viewer' = 'owner') {
    await screen.findByRole('heading', { level: 1, name: 'Structure' });
    await screen.findByRole('button', { name: 'household' });
    if (role === 'viewer') await screen.findByText('View only');
    else await screen.findByRole('button', { name: /^New tag/ });
}

const cardOf = (name: string) => screen.getByRole('button', { name }).closest('.border') as HTMLElement;

describe('the cards', () => {
    it('draws a card per tag: the colour dot, the name, then "N transactions"', async () => {
        serveTags();
        renderTags('phone');
        await settled();

        const card = cardOf('household');
        expect(within(card).getByText('14 transactions')).toBeInTheDocument();
        expect(within(cardOf('gifts')).getByText('1 transaction')).toBeInTheDocument();
        expect(within(cardOf('one-off')).getByText('0 transactions')).toBeInTheDocument();
        // 12px round dot (the desktop's token), the tag's own colour; read before the name.
        const dot = card.querySelector('[aria-hidden="true"].rounded-full') as HTMLElement;
        expect(dot.className).toContain('size-dot-lg');
        expect(dot.className).toContain('order-first');
        expect(dot).toHaveStyle({ backgroundColor: '#14b8a6' });
    });

    it('draws a tag with no colour as the grey dot and no inline colour', async () => {
        serveTags();
        renderTags('phone');
        await settled();

        const dot = cardOf('gifts').querySelector('[aria-hidden="true"].rounded-full') as HTMLElement;
        expect(dot.className).toContain('bg-surface-hover');
        expect(dot.getAttribute('style')).toBeNull();
    });

    it('opens the tag\'s page on a tap, as the desktop name link does', async () => {
        serveTags();
        renderTags('phone');
        await settled();

        await userEvent.click(screen.getByRole('button', { name: 'household' }));
        expect(await screen.findByText('tag page')).toBeInTheDocument();
    });

    it('draws a long list through the windowed list, every card reachable', async () => {
        const many = Array.from({ length: 80 }, (_, i) => tag(`m${i}`, { name: `Tag ${String(i).padStart(2, '0')}`, usageCount: 1, transactionCount: 1 }));
        serveTags({ tags: many });
        renderTags('phone');
        await screen.findByRole('button', { name: 'Tag 00' });

        expect(screen.getByRole('button', { name: 'Tag 79' })).toBeInTheDocument();
        expect(screen.getByTestId('virtuoso-mock')).toBeInTheDocument();
    });
});

describe('who may edit', () => {
    it.each(['owner', 'editor'] as const)('gives %s the "+ New tag" pill, a kebab on each card and Remove N unused', async (role) => {
        serveTags({ role });
        renderTags('phone');
        await settled(role);

        expect(screen.getByRole('button', { name: /^New tag/ })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Actions for household' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Remove 2 unused' })).toBeInTheDocument();
    });

    it('gives a viewer the cards and nothing that writes: no pill, no kebab, no Remove', async () => {
        serveTags({ role: 'viewer' });
        renderTags('phone');
        await settled('viewer');

        expect(screen.queryByRole('button', { name: /New tag/ })).toBeNull();
        expect(screen.queryByRole('button', { name: /^Actions for/ })).toBeNull();
        expect(screen.queryByRole('button', { name: /^Remove \d+ unused/ })).toBeNull();
        // The card still opens the tag's page.
        await userEvent.click(screen.getByRole('button', { name: 'weekly' }));
        expect(await screen.findByText('tag page')).toBeInTheDocument();
    });

    it('draws a viewer the empty state without its New tag button', async () => {
        serveTags({ role: 'viewer', tags: [] });
        renderTags('phone');
        await screen.findByText('No tags yet');
        await screen.findByText('View only');

        expect(screen.queryByRole('button', { name: /New tag/ })).toBeNull();
    });
});

describe('Remove N unused', () => {
    it('is a 48px secondary button that removes at once, with no confirm', async () => {
        const stub = serveTags();
        stub.on('DELETE', ROUTES.tagUnused, { tagsRemoved: 2 });
        renderTags('phone');
        await settled();

        const button = screen.getByRole('button', { name: 'Remove 2 unused' });
        expect(button.className).toContain('h-control-48px');
        await userEvent.click(button);

        await waitFor(() => expect(stub.callsTo('DELETE', ROUTES.tagUnused)).toHaveLength(1));
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('is not drawn when every tag is in use', async () => {
        serveTags({ tags: [tag('t1', { name: 'household', usageCount: 3, transactionCount: 3 })] });
        renderTags('phone');
        await settled();

        // The card is drawn, so the absence is Remove's own.
        expect(screen.getByRole('button', { name: 'household' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /^Remove \d+ unused/ })).toBeNull();
    });

    it('says so above the list when the removal fails', async () => {
        const stub = serveTags();
        stub.on('DELETE', ROUTES.tagUnused, problem(500, 'Nope.'));
        renderTags('phone');
        await settled();

        await userEvent.click(screen.getByRole('button', { name: 'Remove 2 unused' }));

        expect(await screen.findByRole('alert')).toHaveTextContent('Nope.');
        expect(screen.getByRole('button', { name: 'household' })).toBeInTheDocument();
    });
});

describe('the search and the states', () => {
    it('narrows the cards as it is typed in, and offers Clear search when nothing matches', async () => {
        serveTags();
        renderTags('phone');
        await settled();

        await userEvent.type(screen.getByRole('searchbox', { name: 'Search tags' }), 'zq');
        expect(await screen.findByText('Nothing matches “zq”')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'household' })).toBeNull();

        await userEvent.click(screen.getByRole('button', { name: 'Clear search' }));
        expect(await screen.findByRole('button', { name: 'household' })).toBeInTheDocument();
    });

    it('says "No tags yet" with a 48px New tag button and no floating pill', async () => {
        serveTags({ tags: [] });
        renderTags('phone');
        await screen.findByText('No tags yet');

        expect(screen.getByText(/Tags are labels you can put on any transaction/)).toBeInTheDocument();
        const buttons = await screen.findAllByRole('button', { name: /New tag/ });
        // The panel's button is the one New control: the pill is not drawn beside it.
        expect(buttons).toHaveLength(1);
        expect(buttons[0]!.className).toContain('h-control-48px');
    });

    it('says the read failed, with Try again at 48px', async () => {
        const stub = serveTags();
        stub.on('GET', ROUTES.tags, problem(500, 'The tags could not be read.'));
        renderTags('phone');

        expect(await screen.findByText('The tags could not be read.')).toBeInTheDocument();
        const retry = screen.getByRole('button', { name: 'Try again' });
        expect(retry.className).toContain('h-control-48px');
        // The search is off while the read has failed.
        expect(screen.getByRole('searchbox', { name: 'Search tags' })).toBeDisabled();
    });

    it('draws six skeleton cards while the read is on its way', async () => {
        const stub = serveTags();
        stub.on('GET', ROUTES.tags, new Promise(() => {}));
        renderTags('phone');

        const loading = await screen.findByLabelText('Loading tags');
        expect(loading.children).toHaveLength(6);
        expect(screen.getByRole('searchbox', { name: 'Search tags' })).toHaveAttribute('aria-disabled', 'true');
    });
});

describe('the actions sheet', () => {
    it('lists the desktop menu\'s items in its order, titled with the tag', async () => {
        serveTags();
        renderTags('phone');
        await settled();

        await userEvent.click(screen.getByRole('button', { name: 'Actions for weekly' }));
        const sheet = await screen.findByRole('dialog', { name: 'weekly' });

        const items = within(sheet).getAllByRole('button').map((b) => b.textContent);
        expect(items).toEqual(expect.arrayContaining(['Open transactions', 'Edit…', 'Merge…', 'Delete']));
        expect(items.indexOf('Open transactions')).toBeLessThan(items.indexOf('Edit…'));
        expect(items.indexOf('Edit…')).toBeLessThan(items.indexOf('Merge…'));
        expect(items.indexOf('Merge…')).toBeLessThan(items.indexOf('Delete'));
    });

    it('opens the tag\'s page from Open transactions', async () => {
        serveTags();
        renderTags('phone');
        await settled();

        await userEvent.click(screen.getByRole('button', { name: 'Actions for weekly' }));
        await userEvent.click(within(await screen.findByRole('dialog', { name: 'weekly' })).getByRole('button', { name: /^Open transactions/ }));

        expect(await screen.findByText('tag page')).toBeInTheDocument();
    });

    it('leaves Merge off when the ledger holds a single tag', async () => {
        serveTags({ tags: [tag('t1', { name: 'household', usageCount: 1, transactionCount: 1 })] });
        renderTags('phone');
        await settled();

        await userEvent.click(screen.getByRole('button', { name: 'Actions for household' }));
        const sheet = await screen.findByRole('dialog', { name: 'household' });
        const merge = within(sheet).getByRole('button', { name: /^Merge…/ });

        expect(merge).toHaveAttribute('aria-disabled', 'true');
        await userEvent.click(merge);
        expect(screen.queryByRole('dialog', { name: /^Merge/ })).toBeNull();
    });
});

describe('the delete confirm', () => {
    async function askDelete(name: string) {
        await userEvent.click(screen.getByRole('button', { name: `Actions for ${name}` }));
        await userEvent.click(within(await screen.findByRole('dialog', { name })).getByRole('button', { name: /^Delete/ }));
        return screen.findByRole('dialog', { name: `Delete “${name}”?` });
    }

    it('is a sheet with the grab bar, in the form for a tag on transactions the registers show', async () => {
        serveTags();
        renderTags('phone');
        await settled();

        const dialog = await askDelete('household');

        expect(within(dialog).getByText(/deleting it removes it from them/)).toBeInTheDocument();
        expect(within(dialog).getByText('14 transactions')).toBeInTheDocument();
        // The sheet's grab bar: the decorative bar every partial-height sheet draws at its top edge.
        expect(dialog.querySelector('[aria-hidden="true"].rounded-full.w-fixed-40px')).not.toBeNull();
    });

    it('says what a tag used only out of sight is on', async () => {
        serveTags({ tags: [tag('t1', { name: 'household', usageCount: 2, transactionCount: 0 }), tag('t2')] });
        renderTags('phone');
        await settled();

        const dialog = await askDelete('household');
        expect(within(dialog).getByText(/No register shows this tag on a transaction/)).toBeInTheDocument();
    });

    it('says a tag used nowhere is not used on any transaction', async () => {
        serveTags();
        renderTags('phone');
        await settled();

        const dialog = await askDelete('one-off');
        expect(within(dialog).getByText(/It isn’t used on any transaction/)).toBeInTheDocument();
    });

    it('deletes against the tag\'s version, and prints a refusal inside the sheet', async () => {
        const stub = serveTags();
        stub.on('DELETE', ROUTES.tag, problem(500, 'The tag could not be deleted.'));
        renderTags('phone');
        await settled();

        const dialog = await askDelete('weekly');
        await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));

        await waitFor(() => expect(stub.callsTo('DELETE', ROUTES.tag)).toHaveLength(1));
        expect(stub.callsTo('DELETE', ROUTES.tag)[0]!.headers.get('If-Match')).toBe('"2"');
        expect(await within(dialog).findByRole('alert')).toHaveTextContent('The tag could not be deleted.');
    });
});

describe('the New tag sheet', () => {
    async function openCreate() {
        await userEvent.click(screen.getByRole('button', { name: /^New tag/ }));
        return screen.findByRole('dialog', { name: 'New tag' });
    }

    it('draws a name field, "No colour" and the ten swatches as 44px circles, six across', async () => {
        serveTags();
        renderTags('phone');
        await settled();

        const sheet = await openCreate();
        const name = within(sheet).getByLabelText('Name');
        expect(name).toHaveAttribute('maxlength', '64');
        expect(name.className).toContain('h-control-48px');

        const swatches = within(sheet).getAllByRole('button', { name: /^(No colour|Colour #)/ });
        expect(swatches).toHaveLength(11);
        for (const s of swatches) expect(s.className).toContain('size-control-44px');
        expect(swatches[0]!.parentElement!.className).toContain('grid-cols-6');
        // "No colour" is where a new tag starts.
        expect(within(sheet).getByRole('button', { name: 'No colour' })).toHaveAttribute('aria-pressed', 'true');
    });

    it('shows the desktop\'s refusal for a name that is taken, and stays open', async () => {
        const stub = serveTags();
        stub.on('POST', ROUTES.tags, problem(422, 'A tag with that name exists.', 'tag-name-exists'));
        renderTags('phone');
        await settled();

        const sheet = await openCreate();
        await userEvent.type(within(sheet).getByLabelText('Name'), 'weekly');
        await userEvent.click(within(sheet).getByRole('button', { name: 'Create' }));

        expect(await within(sheet).findByRole('alert')).toHaveTextContent('A tag named “weekly” already exists.');
        expect(screen.getByRole('dialog', { name: 'New tag' })).toBeInTheDocument();
    });

    it('refuses an empty name without sending anything', async () => {
        const stub = serveTags();
        renderTags('phone');
        await settled();

        const sheet = await openCreate();
        await userEvent.click(within(sheet).getByRole('button', { name: 'Create' }));

        expect(await within(sheet).findByRole('alert')).toHaveTextContent('Name is required.');
        expect(stub.callsTo('POST', ROUTES.tags)).toHaveLength(0);
    });
});

describe('the Edit tag sheet', () => {
    async function openEdit(name: string) {
        await userEvent.click(screen.getByRole('button', { name: `Actions for ${name}` }));
        await userEvent.click(within(await screen.findByRole('dialog', { name })).getByRole('button', { name: /^Edit…/ }));
        return screen.findByRole('dialog', { name: 'Edit tag' });
    }

    it('has the ten swatches and no "No colour": the edit endpoint cannot clear a colour', async () => {
        serveTags();
        renderTags('phone');
        await settled();

        const sheet = await openEdit('weekly');
        expect(within(sheet).getAllByRole('button', { name: /^Colour #/ })).toHaveLength(10);
        expect(within(sheet).queryByRole('button', { name: 'No colour' })).toBeNull();
        expect(within(sheet).getByRole('button', { name: 'Colour #64748b' })).toHaveAttribute('aria-pressed', 'true');
    });

    it('offers to merge into the tag that has the name, and opens Merge with it chosen', async () => {
        const stub = serveTags();
        stub.on('PATCH', ROUTES.tag, problem(422, 'A tag with that name exists.', 'tag-name-exists'));
        renderTags('phone');
        await settled();

        const sheet = await openEdit('weekly');
        const name = within(sheet).getByLabelText('Name');
        await userEvent.clear(name);
        await userEvent.type(name, 'Household');
        await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }));

        const link = await within(sheet).findByRole('button', { name: 'Merge “weekly” into “household” instead…' });
        expect(link.className).toContain('min-h-control-44px');
        await userEvent.click(link);

        const merge = await screen.findByRole('dialog', { name: 'Merge “weekly”' });
        expect(within(merge).getByRole('button', { name: /^Merge into/ })).toHaveTextContent('household');
        expect(within(merge).getByRole('button', { name: 'Merge' })).not.toHaveAttribute('aria-disabled');
    });
});

describe('the Merge sheet', () => {
    async function openMerge(name: string) {
        await userEvent.click(screen.getByRole('button', { name: `Actions for ${name}` }));
        await userEvent.click(within(await screen.findByRole('dialog', { name })).getByRole('button', { name: /^Merge…/ }));
        return screen.findByRole('dialog', { name: `Merge “${name}”` });
    }

    it('keeps Merge off until a target is chosen, from a list of the other tags A to Z', async () => {
        serveTags();
        renderTags('phone');
        await settled();

        const sheet = await openMerge('weekly');
        const merge = within(sheet).getByRole('button', { name: 'Merge' });
        expect(merge).toHaveAttribute('disabled');

        await userEvent.click(within(sheet).getByRole('button', { name: /^Merge into/ }));
        const picker = await screen.findByRole('dialog', { name: 'Merge into' });
        const names = within(picker).getAllByRole('button', { name: (n) => n !== 'Close' }).map((b) => b.textContent);
        // Every other tag, A to Z; the tag being folded away is not among them.
        expect(names).toEqual(['gifts', 'household', 'one-off', 'travel']);
        expect(within(picker).getByRole('searchbox', { name: 'Search tags' })).toBeInTheDocument();

        await userEvent.click(within(picker).getByRole('button', { name: 'household' }));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Merge into' })).toBeNull());
        expect(within(sheet).getByRole('button', { name: 'Merge' })).not.toHaveAttribute('disabled');
        // What moves, once a target is chosen.
        expect(within(sheet).getByText(/permanently deletes “weekly”/)).toBeInTheDocument();
        expect(within(sheet).getByText('7 tag assignments')).toBeInTheDocument();
        // The paragraph keeps the desktop's relaxed leading at the note's 13px; the note's own tighter
        // leading must not replace it.
        const paragraph = within(sheet).getByText(/permanently deletes “weekly”/);
        expect(paragraph).toHaveClass('leading-relaxed', 'text-[0.8125rem]');
        expect(paragraph.className).not.toContain('leading-[1.3]');
    });

    it('says the merge in a line above the list, in the desktop\'s words', async () => {
        const stub = serveTags();
        stub.on('POST', ROUTES.tagMerge, { transactionsRepointed: 6, savedReportsRepointed: 1 });
        renderTags('phone');
        await settled();

        const sheet = await openMerge('weekly');
        await userEvent.click(within(sheet).getByRole('button', { name: /^Merge into/ }));
        await userEvent.click(within(await screen.findByRole('dialog', { name: 'Merge into' })).getByRole('button', { name: 'household' }));
        await userEvent.click(within(sheet).getByRole('button', { name: 'Merge' }));

        expect(await screen.findByRole('status')).toHaveTextContent(
            'Merged “weekly” into “household”: 6 tag assignments moved; 1 saved report now filters on “household”.',
        );
        await waitFor(() => expect(screen.queryByRole('dialog', { name: /^Merge/ })).toBeNull());
    });
});
