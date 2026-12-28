import { describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { CheckList } from '@/components/ui/CheckList';

import {
    categoryAccount, installPhoneRegisterHarness, LONG_NAME, renderAt, serve, settled,
} from './phoneRegisterTestKit';

/**
 * The lists inside the phone's Filter sheet: a long name is cut inside its row, a pill
 * names its security as the register's Filter does, and the footer's match count is drawn
 * while a filter applies. jsdom has no layout, so a length is asserted as the classes that
 * fix it.
 */

installPhoneRegisterHarness();

async function openSecurities() {
    await userEvent.click(await screen.findByRole('button', { name: 'Filter' }));
    await screen.findByRole('dialog', { name: 'Filter' });
    await userEvent.click(screen.getByRole('button', { name: 'Securities' }));
    return screen.findByRole('dialog', { name: 'Securities' });
}

describe('the Filter sheet\'s lists', () => {
    it('cuts a long name inside its row and keeps the box its size', async () => {
        serve();
        renderAt();
        await settled();

        const list = await openSecurities();

        const box = within(list).getByRole('checkbox', { name: new RegExp(LONG_NAME) });
        expect(box).toHaveClass('flex-none');
        const text = box.nextElementSibling as HTMLElement;
        expect(text).toHaveClass('min-w-0');
        expect(within(text).getByText(LONG_NAME)).toHaveClass('min-w-0', 'truncate');
        // The ticker beside it is not cut.
        expect(within(text).getByText('TWSM')).toHaveClass('flex-none');
    });

    it('names a picked security on its pill as the register\'s Filter does: its ticker, else its name', async () => {
        serve();
        renderAt();
        await settled();
        const list = await openSecurities();

        await userEvent.click(within(list).getByRole('checkbox', { name: /^Index Fund\s*IDX$/ }));
        await userEvent.click(within(list).getByRole('checkbox', { name: 'Unlisted Note' }));
        await userEvent.click(within(list).getByRole('button', { name: 'Back' }));

        const pills = await screen.findByRole('list', { name: 'Securities' });
        expect(within(pills).getByText('IDX')).toBeInTheDocument();
        // No ticker: the name alone.
        expect(within(pills).getByText('Unlisted Note')).toBeInTheDocument();
        expect(within(pills).getByRole('button', { name: 'Remove IDX' })).toBeInTheDocument();
    });

    it('prints the match count in the footer only while a filter applies, as the drawing does', async () => {
        serve();
        renderAt();
        await settled();
        await userEvent.click(await screen.findByRole('button', { name: 'Filter' }));
        const sheet = await screen.findByRole('dialog', { name: 'Filter' });
        expect(within(sheet).queryByText(/\d+ matches?$/)).toBeNull();

        await userEvent.click(within(sheet).getByRole('button', { name: 'Securities' }));
        const list = await screen.findByRole('dialog', { name: 'Securities' });
        await userEvent.click(within(list).getByRole('checkbox', { name: /^Index Fund\s*IDX$/ }));
        // A list page's footer counts its shown rows; the match count is the first page's.
        expect(within(list).queryByText(/\d+ matches?$/)).toBeNull();
        await userEvent.click(within(list).getByRole('button', { name: 'Back' }));

        const first = await screen.findByRole('dialog', { name: 'Filter · 1' });
        await waitFor(() => expect(within(first).getByText(/\d+ matches?$/)).toBeInTheDocument());
    });
});

describe('the Filter sheet\'s list footer', () => {
    const ticked = (list: HTMLElement) => within(list)
        .getAllByRole('checkbox')
        .filter((box) => (box as HTMLInputElement).checked)
        .map((box) => box.getAttribute('aria-label') ?? box.closest('label')?.textContent ?? '');

    it('says how many rows the search shows, as the desktop list does', async () => {
        serve();
        renderAt();
        await settled();
        const list = await openSecurities();
        const all = within(list).getAllByRole('checkbox').length;

        expect(within(list).getByRole('status')).toHaveTextContent(`${all} shown`);
        await userEvent.type(within(list).getByRole('searchbox'), 'idx');
        expect(within(list).getByRole('status')).toHaveTextContent('1 shown');
    });

    it('ticks and unticks only the rows shown, leaving a ticked row the search hides', async () => {
        serve();
        renderAt();
        await settled();
        const list = await openSecurities();
        await userEvent.click(within(list).getByRole('checkbox', { name: 'Unlisted Note' }));

        await userEvent.type(within(list).getByRole('searchbox'), 'idx');
        await userEvent.click(within(list).getByRole('button', { name: 'Select all' }));
        await userEvent.clear(within(list).getByRole('searchbox'));
        // The shown row is ticked and the hidden one kept; nothing else was ticked.
        expect(ticked(list)).toHaveLength(2);
        expect(within(list).getByRole('checkbox', { name: /^Index Fund\s*IDX$/ })).toBeChecked();
        expect(within(list).getByRole('checkbox', { name: 'Unlisted Note' })).toBeChecked();

        await userEvent.type(within(list).getByRole('searchbox'), 'idx');
        await userEvent.click(within(list).getByRole('button', { name: 'Clear' }));
        await userEvent.clear(within(list).getByRole('searchbox'));
        // Clear took out the shown row only.
        expect(ticked(list)).toHaveLength(1);
        expect(within(list).getByRole('checkbox', { name: 'Unlisted Note' })).toBeChecked();
    });

    it('draws Select all and Clear as the desktop list does: a matching pair of accent text buttons', async () => {
        serve();
        renderAt();
        await settled();
        const list = await openSecurities();
        const selectAll = within(list).getByRole('button', { name: 'Select all' });
        const clear = within(list).getByRole('button', { name: 'Clear' });

        // The desktop's own pair, read from the desktop list rather than written down here.
        const desktop = render(
            <CheckList label="Securities" options={[{ id: 'a', label: 'Alpha' }]} selected={[]} onChange={() => {}} />,
        );
        const inDesktop = within(desktop.container);
        await userEvent.click(inDesktop.getByRole('searchbox'));
        const desktopClasses = Array.from(inDesktop.getByRole('button', { name: 'Select all' }).classList);
        desktop.unmount();

        // Both weigh the same, and each carries every class of the desktop's, but the 12px size,
        // which the phone raises to 13px with a 44px target.
        expect(clear.className).toBe(selectAll.className);
        for (const cls of desktopClasses.filter((c) => c !== 'text-xs')) expect(selectAll).toHaveClass(cls);
        expect(selectAll).toHaveClass('text-accent', 'min-h-control-44px', 'text-[0.8125rem]');
        // The footer's own buttons are not drawn as a ghost and a secondary beside them.
        expect(selectAll).not.toHaveClass('border');
        expect(clear).not.toHaveClass('border');
        // The count is the desktop's muted line, at the phone's size.
        expect(within(list).getByRole('status')).toHaveClass('text-text-muted', 'text-[0.8125rem]');
    });

    it('keeps Done, and takes the two buttons off while the search shows nothing', async () => {
        serve();
        renderAt();
        await settled();
        const list = await openSecurities();

        await userEvent.type(within(list).getByRole('searchbox'), 'zzz');

        expect(within(list).getByRole('button', { name: 'Select all' })).toBeDisabled();
        expect(within(list).getByRole('button', { name: 'Clear' })).toBeDisabled();
        expect(within(list).getByRole('button', { name: 'Done' })).toBeEnabled();
    });
});

describe('the Filter sheet\'s picker rows', () => {
    it('end in the same down chevron as the editor\'s picker rows, in the same colour', async () => {
        serve();
        renderAt();
        await settled();
        await userEvent.click(await screen.findByRole('button', { name: 'Filter' }));
        const sheet = await screen.findByRole('dialog', { name: 'Filter' });

        const chevrons = ['Categories', 'Tags', 'Securities'].map((name) => {
            const row = within(sheet).getByRole('button', { name });
            expect(row.querySelector('svg.lucide-chevron-right')).toBeNull();
            return row.querySelector('svg.lucide-chevron-down')!.getAttribute('class');
        });
        expect(chevrons[0]).toContain('text-text-subtle');
        expect(new Set(chevrons).size).toBe(1);
    });
});

describe('the Filter sheet\'s captions', () => {
    it('print in the editors\' capitals and tracking at 13px, not in sentence case', async () => {
        serve();
        renderAt();
        await settled();
        await userEvent.click(await screen.findByRole('button', { name: 'Filter' }));
        const sheet = await screen.findByRole('dialog', { name: 'Filter' });

        for (const caption of ['Date from', 'Amount max', 'Tags']) {
            const el = within(sheet).getAllByText(caption).find((n) => n.tagName === 'SPAN')!;
            expect(el).toHaveClass('uppercase', 'tracking-wider', 'font-semibold', 'text-[0.8125rem]');
        }
    });
});

const RETIRED = '00000000-0000-0000-0000-000000000411';

describe('the Filter sheet\'s inactive categories', () => {
    async function openFilter() {
        serve({ moreAccounts: [categoryAccount(RETIRED, 'Retired Fees', { isActive: false })] });
        renderAt();
        await settled();
        await userEvent.click(await screen.findByRole('button', { name: 'Filter' }));
        return screen.findByRole('dialog', { name: 'Filter' });
    }

    it('puts Show inactive categories on the first page, ticked, directly under the Categories row', async () => {
        const sheet = await openFilter();

        const box = within(sheet).getByRole('checkbox', { name: 'Show inactive categories' });
        expect(box).toBeChecked();
        const row = within(sheet).getByRole('button', { name: 'Categories' });
        expect(row.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        // Before the Tags field: it belongs to the Category field.
        const tagsRow = within(sheet).getByRole('button', { name: 'Tags' });
        expect(box.compareDocumentPosition(tagsRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

        await userEvent.click(row);
        const page = await screen.findByRole('dialog', { name: 'Categories' });
        expect(within(page).queryByRole('checkbox', { name: 'Show inactive categories' })).toBeNull();
    });

    it('lists an inactive category marked Inactive while ticked, and leaves it out once unticked', async () => {
        const sheet = await openFilter();

        await userEvent.click(within(sheet).getByRole('button', { name: 'Categories' }));
        let page = await screen.findByRole('dialog', { name: 'Categories' });
        expect(within(page).getByRole('checkbox', { name: /^Retired Fees\s*Inactive$/ })).toBeInTheDocument();
        await userEvent.click(within(page).getByRole('button', { name: 'Back' }));

        await userEvent.click(within(await screen.findByRole('dialog', { name: 'Filter' })).getByRole('checkbox', { name: 'Show inactive categories' }));
        await userEvent.click(screen.getByRole('button', { name: 'Categories' }));
        page = await screen.findByRole('dialog', { name: 'Categories' });
        expect(within(page).queryByRole('checkbox', { name: /Retired Fees/ })).toBeNull();
        expect(within(page).getByRole('checkbox', { name: /Dividends/ })).toBeInTheDocument();
    });

    it('keeps an inactive category that is already picked, even unticked', async () => {
        const sheet = await openFilter();
        await userEvent.click(within(sheet).getByRole('button', { name: 'Categories' }));
        const page = await screen.findByRole('dialog', { name: 'Categories' });
        await userEvent.click(within(page).getByRole('checkbox', { name: /Retired Fees/ }));
        await userEvent.click(within(page).getByRole('button', { name: 'Back' }));

        const first = await screen.findByRole('dialog', { name: 'Filter · 1' });
        await userEvent.click(within(first).getByRole('checkbox', { name: 'Show inactive categories' }));
        await userEvent.click(within(first).getByRole('button', { name: 'Categories' }));

        const again = await screen.findByRole('dialog', { name: 'Categories' });
        expect(within(again).getByRole('checkbox', { name: /Retired Fees/ })).toBeChecked();
    });
});
