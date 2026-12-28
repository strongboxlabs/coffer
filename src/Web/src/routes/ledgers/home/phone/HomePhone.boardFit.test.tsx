import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';

import { problem } from '@/lib/annotations/fetchStub';
import type { AccountSummary, LedgerEntry } from '@/lib/types';

import { panelOf } from './homePhoneFixtures';
import {
    account, bankRow, CARD, CHECKING, homeStub, installHomePhoneHarness, layoutWith, occurrence, renderHomePhone, txnEntry,
} from './homePhoneTestKit';

installHomePhoneHarness();

// Fit details of the phone Overview (spacing, wrapping, touch sizes), each pinned by the class or
// the text that draws it. Layout itself is not measured here (jsdom has none): a class assertion
// names the rule the geometry comes from. Every name and figure is invented.

const later = '2026-03-15';
const bills = () => panelOf(/^Bills & income/);
const rowOf = async (widget: HTMLElement, text: string | RegExp) => (await within(widget).findByText(text)).closest('li') as HTMLElement;

describe('the Overview panel head on a phone', () => {
    it('keeps "overdue + 14 days" together, so Bills & income wraps before it and never inside it', async () => {
        homeStub({ upcoming: [occurrence({ date: later, payee: 'Payee M' })] });
        renderHomePhone();

        const widget = await bills();
        await within(widget).findByText('Payee M');
        const heading = within(widget).getByRole('heading', { level: 2 });
        expect(heading).toHaveTextContent('Bills & income · overdue + 14 days');
        const horizon = within(heading).getByText('overdue + 14 days');
        expect(horizon).toHaveClass('whitespace-nowrap');
        // The anchor: the title's own words are not held together, so they are the part that wraps.
        expect(heading.className).not.toContain('whitespace-nowrap');
    });

    it('draws a two-line head at 48px: the head\'s own padding is 4px a side, not 8px', async () => {
        homeStub({ upcoming: [occurrence({ date: later, payee: 'Payee M' })] });
        renderHomePhone();

        const widget = await bills();
        await within(widget).findByText('Payee M');
        const heading = within(widget).getByRole('heading', { level: 2 });
        expect(heading).toHaveClass('py-1');
        expect(heading).not.toHaveClass('py-2');
        // A one-line head still meets the 44px target: the head's own floor.
        expect(heading.parentElement).toHaveClass('min-h-control-44px');
    });
});

describe('Bills & income rows on a phone', () => {
    it('draws a row as 36px and 44px lines with no padding above them (80px, not 84px)', async () => {
        homeStub({ upcoming: [occurrence({ date: later, payee: 'Payee M' })] });
        renderHomePhone();

        const row = await rowOf(await bills(), 'Payee M');
        expect(row.className).not.toMatch(/(?:^|\s)pt-1(?:\s|$)/);
        const [one, two] = Array.from(row.children) as HTMLElement[];
        expect(one).toHaveClass('min-h-control-36px');
        expect(two).toHaveClass('min-h-control-44px');
    });

    it('pulls the kebab\'s empty box into the row\'s padding, so its dots sit at the row\'s edge', async () => {
        homeStub({ upcoming: [occurrence({ date: later, payee: 'Payee M' }), occurrence({ date: '2026-03-10', reminderId: 'late', payee: 'Payee Late' })] });
        renderHomePhone();

        const widget = await bills();
        for (const payee of ['Payee M', 'Payee Late']) {
            const kebab = within(await rowOf(widget, new RegExp(`^${payee}`))).getByRole('button', { name: `Actions for ${payee}` });
            expect(kebab).toHaveClass('-mr-3', 'size-control-44px');
        }
    });

    // The box is 44px and the word about 30: start-aligned, the spare width falls after "Undo" (between
    // it and the kebab), so the gap after "·" is a normal space; end-aligned it fell before the word
    // and the gap read twice as wide.
    it('lets "Skipped · Undo" sit with normal spacing: Undo\'s 44px box grows to its right', async () => {
        homeStub({
            prefs: layoutWith({ bills: { settings: { showPosted: true } } }),
            upcoming: [occurrence({ date: later, reminderId: 'skip', payee: 'Payee Skip', kind: 'skipped' })],
        });
        renderHomePhone();

        const undo = within(await rowOf(await bills(), 'Payee Skip')).getByRole('button', { name: 'Undo' });
        expect(undo).toHaveClass('justify-start', 'min-h-control-44px', 'min-w-control-44px');
        expect(undo).not.toHaveClass('justify-center', 'justify-end');
    });

    // The cannot-check row puts the word at the row's right edge: the 44px
    // box's spare width falls before it, not on both sides as a centred word leaves it.
    it('puts the cannot-check row\'s Retry word at the row\'s right edge', async () => {
        const stub = homeStub();
        stub.on('GET', /\/api\/ledgers\/attention$/, problem(500, 'Down.'));
        renderHomePhone();

        const row = await screen.findByText(/^Couldn't check for problems/);
        const retry = within(row).getByRole('button', { name: 'Retry' });
        expect(retry).toHaveClass('justify-end', 'min-h-control-44px', 'min-w-control-44px');
        expect(retry).not.toHaveClass('justify-center');
    });
});

describe('Problems on a phone', () => {
    it('prints the collapsed all-clear line at the 13px note size, as the other notes are', async () => {
        homeStub();
        renderHomePhone();

        const line = await within(await panelOf(/^Problems/)).findByText(/^No open problems · consistency not checked yet/);
        expect(line).toHaveClass('text-[0.8125rem]', 'text-text-muted');
        expect(line).not.toHaveClass('text-xs');
    });

    it('keeps the uncollapsed all-clear line as it was: padded 16px, at the row text size', async () => {
        homeStub({ prefs: layoutWith({ problems: { settings: { collapseWhenClear: false } } }) });
        renderHomePhone();

        const line = await within(await panelOf(/^Problems/)).findByText(/^No open problems · consistency not checked yet/);
        expect(line).toHaveClass('p-4', 'text-sm', 'text-text-muted');
        expect(line).not.toHaveClass('text-[0.8125rem]');
    });
});

describe('Feeds & checks fact rows on a phone', () => {
    const PRICED = {
        id: 'sec-1', ticker: 'AAA', cusip: null, name: 'Security A', assetClass: null, exchange: null, isActive: true,
        totalQuantity: 10, latestPrice: 5, latestPriceAsOf: '2026-03-04', priceCurrencyCode: 'USD', shareDecimals: 0,
    };

    it('keeps a date together, so a wrapped detail never splits "Mar 4"', async () => {
        const stub = homeStub();
        stub.on('GET', /\/securities$/, [PRICED]);
        renderHomePhone();

        const widget = await panelOf(/^Feeds & checks/);
        const detail = await within(widget).findByText(/oldest price used/);
        expect(detail.textContent).toContain('oldest price used Mar\u00a04');
        expect(detail.textContent).not.toContain('Mar 4');
    });

    it('lines the name up with the first line of the value, not the middle of a wrapped one', async () => {
        const stub = homeStub();
        stub.on('GET', /\/securities$/, [PRICED]);
        renderHomePhone();

        const widget = await panelOf(/^Feeds & checks/);
        const name = within(widget).getByRole('link', { name: 'Prices' });
        const value = (await within(widget).findByText(/oldest price used/)).parentElement!;
        // 12px of top padding centres a 20px first line in the name's 44px box.
        expect(value).toHaveClass('self-start', 'pt-3', 'pb-1');
        expect(value).not.toHaveClass('self-center');
        expect(name).toHaveClass('min-h-control-44px', 'w-fixed-80px');
        expect(value.parentElement).toBe(name.parentElement);
    });
});

describe('To review rows on a phone', () => {
    const ACCOUNTS: AccountSummary[] = [
        account({ id: CHECKING, name: 'Account A', accountType: 'bank', needsReviewCount: 1 }),
        account({ id: CARD, name: 'Card A', accountType: 'credit_card', needsReviewCount: 0 }),
    ];
    const ENTRY: LedgerEntry = txnEntry(bankRow({
        id: 'leg-1', headerId: 'h-1', accountId: CHECKING, payee: 'Payee 1', amount: -38.4, needsReview: true,
        postedAt: '2026-03-11T00:00:00Z', origin: 'online_import', providerKey: 'simplefin',
    }));

    it('draws a row as 36px and 44px lines with no padding above them (80px, not 84px)', async () => {
        homeStub({ accounts: ACCOUNTS, entries: [ENTRY] });
        renderHomePhone();

        const row = await rowOf(await panelOf(/^To review/), 'Payee 1');
        expect(row.className).not.toMatch(/(?:^|\s)pt-1(?:\s|$)/);
        const [one, two] = Array.from(row.children) as HTMLElement[];
        expect(one).toHaveClass('min-h-control-36px');
        expect(two).toHaveClass('min-h-control-44px');
    });

    it('draws Review… and the kebab as one trailing group, with no gap between them and the kebab\'s box in the padding', async () => {
        homeStub({ accounts: ACCOUNTS, entries: [ENTRY] });
        renderHomePhone();

        const row = await rowOf(await panelOf(/^To review/), 'Payee 1');
        const review = within(row).getByRole('button', { name: 'Review…' });
        const kebab = within(row).getByRole('button', { name: 'Actions for Payee 1' });
        const group = review.parentElement!;
        expect(group).toBe(kebab.parentElement);
        expect(group).toHaveClass('-mr-3', 'flex', 'shrink-0', 'items-center');
        expect(group.className).not.toMatch(/(?:^|\s)gap-/);
        // The anchor: the group is a part of the second line, not the whole of it.
        expect(group.parentElement).toHaveClass('min-h-control-44px');
        expect(review).toHaveClass('min-h-control-44px');
        expect(kebab).toHaveClass('size-control-44px');
    });

    it('draws a viewer\'s Open → in the same trailing group as the kebab', async () => {
        homeStub({ role: 'viewer', accounts: ACCOUNTS, entries: [ENTRY] });
        renderHomePhone();

        const row = await rowOf(await panelOf(/^To review/), 'Payee 1');
        const open = within(row).getByRole('link', { name: 'Open →' });
        const kebab = within(row).getByRole('button', { name: 'Actions for Payee 1' });
        expect(open.parentElement).toBe(kebab.parentElement);
        expect(open.parentElement).toHaveClass('-mr-3');
    });
});
