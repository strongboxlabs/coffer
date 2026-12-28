import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { GROCERIES, installBankPhoneHarness, renderAt, row, serve, settled } from './bankPhoneTestKit';

/**
 * The docked bar's strip of buttons scrolls sideways; its right edge fades while there is
 * more to reach and not at its end. jsdom lays nothing out, so the strip is given a width and
 * a scroll position. The bank register's bar also words Move and the Edit list by the kind of
 * register it is on.
 */

installBankPhoneHarness();

let scrollLeft = 0;
const saved = new Map<string, PropertyDescriptor | undefined>();
const isStrip = (el: Element) => el.classList.contains('overflow-x-auto');

beforeEach(() => {
    scrollLeft = 0;
    const define = (name: string, get: (el: Element) => number) => {
        saved.set(name, Object.getOwnPropertyDescriptor(Element.prototype, name));
        Object.defineProperty(Element.prototype, name, {
            configurable: true,
            get(this: Element) { return get(this); },
            set(this: Element, v: number) { if (isStrip(this)) scrollLeft = v; },
        });
    };
    define('scrollWidth', (el) => (isStrip(el) ? 700 : 0));
    define('clientWidth', (el) => (isStrip(el) ? 390 : 0));
    define('scrollLeft', (el) => (isStrip(el) ? scrollLeft : 0));
});
afterEach(() => {
    for (const [name, descriptor] of saved) {
        if (descriptor) Object.defineProperty(Element.prototype, name, descriptor);
        else delete (Element.prototype as unknown as Record<string, unknown>)[name];
    }
    saved.clear();
});

async function selectFirst() {
    await userEvent.click(await screen.findByRole('button', { name: 'Select' }));
    await userEvent.click((await screen.findAllByRole('checkbox', { name: /^Select transaction / }))[0]!);
    return screen.findByRole('region', { name: 'Bulk actions' });
}

describe('the bulk strip\'s edge', () => {
    it('fades the strip\'s right edge while there is more to scroll to, and not at its end', async () => {
        serve();
        renderAt();
        await settled();

        const region = await selectFirst();
        const strip = region.querySelector<HTMLElement>('.overflow-x-auto')!;
        expect(within(region).getByTestId('bulk-strip-fade')).toHaveClass('w-fixed-36px');

        scrollLeft = 310;
        fireEvent.scroll(strip);
        await waitFor(() => expect(within(region).queryByTestId('bulk-strip-fade')).toBeNull());

        scrollLeft = 0;
        fireEvent.scroll(strip);
        await waitFor(() => expect(within(region).getByTestId('bulk-strip-fade')).toBeInTheDocument());
    });

    it('pads each button on the 12px step, so a third button shows whole before the fade', async () => {
        serve();
        renderAt();
        await settled();

        const region = await selectFirst();

        expect(within(region).getByRole('button', { name: /Cleared/ })).toHaveClass('px-3');
    });
});

describe('the bank bar\'s words', () => {
    it('says Move to account… and lists Payee, Memo, Date, Category and Tags on an account\'s register', async () => {
        serve();
        renderAt();
        await settled();

        const region = await selectFirst();
        expect(within(region).getByRole('button', { name: 'Move to account…' })).toBeInTheDocument();
        await userEvent.click(within(region).getByRole('button', { name: 'Edit ▾' }));
        const list = await screen.findByRole('dialog', { name: 'Edit the selection' });
        expect(within(list).getAllByRole('button').map((b) => b.textContent?.trim()))
            .toEqual(expect.arrayContaining(['Payee…', 'Memo…', 'Date…', 'Category…', 'Tags…']));
    });

    it('says Move to category… and leaves Category out of the Edit list on a category\'s register', async () => {
        serve({ rows: [row({ accountId: GROCERIES })] });
        renderAt({ accountId: GROCERIES });
        await settled('Groceries');

        const region = await selectFirst();
        expect(within(region).getByRole('button', { name: 'Move to category…' })).toBeInTheDocument();
        await userEvent.click(within(region).getByRole('button', { name: 'Edit ▾' }));
        const list = await screen.findByRole('dialog', { name: 'Edit the selection' });
        const items = within(list).getAllByRole('button').map((b) => b.textContent?.trim());
        expect(items).toEqual(expect.arrayContaining(['Payee…', 'Memo…', 'Date…', 'Tags…']));
        expect(items).not.toContain('Category…');
    });
});
