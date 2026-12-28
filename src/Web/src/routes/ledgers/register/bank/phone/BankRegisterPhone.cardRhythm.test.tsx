import { describe, expect, it } from 'vitest';
import { within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { groupEntry, installBankPhoneHarness, renderAt, row, serve, settled, splitLegs } from './bankPhoneTestKit';

/** The bank card's vertical rhythm. jsdom has no layout, so a length is asserted as the classes
 *  that fix it. */

installBankPhoneHarness();

describe('a card\'s rhythm', () => {
    it('seats the title line at 24px, the chips 6px below it and the date line 6px below them', async () => {
        serve({ rows: [row({ payee: 'Plain', memo: 'A note', tags: ['Q4'] })] });
        renderAt();
        const [card] = await settled();

        const title = within(card!).getByText('Plain').closest('div[class*="min-h-control-24px"]');
        expect(title).not.toBeNull();
        expect(title).toHaveClass('flex', 'items-center', 'gap-2');
        const chips = within(card!).getByText('Food/Groceries').closest('div[class*="flex-wrap"]');
        expect(chips).toHaveClass('mt-1.5', 'gap-x-2', 'gap-y-1.5');
        const dateLine = within(card!).getByText('Balance').closest('div[class*="justify-between"]');
        // 6px before the date line, which is 18px tall (13px text at 1.4).
        expect(dateLine).toHaveClass('mt-1.5', 'text-[0.8125rem]', 'leading-[1.4]');
    });

    it('spaces the date line the same whether or not a memo or tags sit above it', async () => {
        serve({ rows: [row({ payee: 'Plain' }), row({ payee: 'Noted', memo: 'A note', tags: ['Q4'] })] });
        renderAt();
        const [plain, noted] = await settled();

        for (const card of [plain!, noted!]) {
            expect(within(card).getByText('Balance').closest('div[class*="justify-between"]'))
                .toHaveClass('mt-1.5');
        }
        // The memo sits 2px under the chips; the tags 6px under the memo.
        expect(within(noted!).getByText('A note').closest('div')).toHaveClass('mt-0.5');
        expect(within(noted!).getByText('Q4').closest('div[class*="mt-1.5"]')).not.toBeNull();
    });

    it('draws the Balance figure at 13px like the date, not the body\'s 14px', async () => {
        serve({ rows: [row()] });
        renderAt();
        const [card] = await settled();

        expect(within(card!).getByText('$1,234.56')).not.toHaveClass('text-sm');
    });

    it('seats the status glyph in a 52px gutter whose button is 44px', async () => {
        serve({ rows: [row()] });
        renderAt();
        const [card] = await settled();

        const cycle = within(card!).getByRole('button', { name: /^Cycle reconciliation status/ });
        expect(cycle.parentElement).toHaveClass('w-fixed-52px', 'flex-none');
        expect(cycle).toHaveClass('size-control-44px');
    });

    it('keeps the split toggle a 44px target in a 32px slot: -my-1.5, so it does not reach into the payee line', async () => {
        const legs = splitLegs('grp-1', 'hdr-s', [-60, -30]);
        serve({ entries: [groupEntry('grp-1', legs)], rows: legs });
        renderAt();
        const [card] = await settled();

        const toggle = within(card!).getByRole('button', { name: /2 splits/ });
        expect(toggle).toHaveClass('min-h-control-44px', '-my-1.5', '-ml-1.5', 'gap-1', 'px-1.5');
        expect(toggle).not.toHaveClass('-my-3');
        await userEvent.click(toggle);
        expect(toggle).toHaveAttribute('aria-expanded', 'true');
    });

    it('nests a split line under its parent: its own plane, the └ mark, and no gutter badge', async () => {
        const legs = splitLegs('grp-1', 'hdr-s', [-60, -30]);
        serve({ entries: [groupEntry('grp-1', legs)], rows: legs });
        renderAt();
        const [card] = await settled();
        await userEvent.click(within(card!).getByRole('button', { name: /2 splits/ }));

        const [line] = await within(document.body).findAllByRole('button', { name: /^Actions for split line / });
        const frame = line!.parentElement!;
        expect(frame.textContent).toContain('└');
        expect(frame).not.toBe(card);
        expect(within(frame).queryByRole('button', { name: /^Cycle reconciliation status/ })).toBeNull();
    });

    it('draws a split line at the card\'s rhythm: py-2, baseline first line, chips and tags indented under the memo', async () => {
        const legs = splitLegs('grp-1', 'hdr-s', [-60, -30]);
        serve({ entries: [groupEntry('grp-1', legs)], rows: legs });
        renderAt();
        const [card] = await settled();
        await userEvent.click(within(card!).getByRole('button', { name: /2 splits/ }));

        const [line] = await within(document.body).findAllByRole('button', { name: /^Actions for split line / });
        const frame = line!.parentElement!;
        const mark = Array.from(frame.querySelectorAll('span')).find((el) => el.textContent === '└')!;
        const firstLine = mark.parentElement!;
        const body = firstLine.parentElement!;
        expect(firstLine).toHaveClass('items-baseline');
        expect(firstLine).not.toHaveClass('items-center');
        expect(body).toHaveClass('py-2', 'pr-4');
        expect(body).not.toHaveClass('py-2.5');
        const chipLine = body.querySelector('.flex-wrap');
        expect(chipLine).not.toBeNull();
        expect(chipLine).toHaveClass('mt-1.5', 'pl-4');
        expect(chipLine).not.toHaveClass('pl-5');
    });
});
