import { describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { Button } from '@/components/ui/Button';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import type { AccountSummary, LedgerInvestmentAction } from '@/lib/types';

import { RegisterStatusMenu } from '../../shell/RegisterStatusMenu';

import {
    BROKERAGE_ID, HEADER_ID, SECURITY_ID, brokerage, draftOf, editorConflictFixture, installEditorHarness, mountEditor,
    stubbed,
} from './editorSheetFixtures';

/**
 * The phone editor draws the desktop's cues: the highlight of a suggestion, the soft fill of a
 * chosen segment, the weights of a picked row, the hairline between groups, a tag list's native
 * checkbox colour, the figure and symbol faces. Each is read from the phone's own DOM and, where the desktop
 * draws the same part, held equal to it. Only what a touch screen needs differs: sizes and
 * the printed note under an armed merge card. Mocked at `fetch`; every name and figure is synthetic.
 */

installEditorHarness([{ name: 'Payee Alpha', count: 3, lastUsedAt: '2026-05-01T00:00:00Z' }]);

const NEW_TITLE = 'New investment transaction';
const CHECKING_ID = '00000000-0000-0000-0000-000000000301';
const FEES_ID = '00000000-0000-0000-0000-000000000401';
const OTHER_SECURITY_ID = '00000000-0000-0000-0000-000000000901';

const account = (id: string, name: string, accountType: string, over: Partial<AccountSummary> = {}): AccountSummary => ({
    ...brokerage('USD'), id, name, accountType: accountType as AccountSummary['accountType'], ...over,
});
const ACCOUNTS: AccountSummary[] = [
    brokerage('USD'),
    account(CHECKING_ID, 'Checking A', 'bank'),
    account(FEES_ID, 'Investment Fees', 'category', { categoryKind: 'expense' }),
];

const security = (id: string, ticker: string, name: string) => ({
    id, ticker, cusip: null, name, assetClass: null, exchange: null, isActive: true, totalQuantity: 0,
    latestPrice: null, latestPriceAsOf: null, priceCurrencyCode: 'USD', shareDecimals: 12,
});

const sheet = () => screen.getByRole('dialog', { name: NEW_TITLE });
const rowOf = (name: RegExp) => within(sheet()).getByRole('button', { name });

function open(shell: 'desktop' | 'phone', action: LedgerInvestmentAction | null, over = {}) {
    return mountEditor(shell, 'USD', {
        accounts: ACCOUNTS,
        mode: { kind: 'new', initialDraft: draftOf(action, over), onCreated: vi.fn() },
    });
}

const VALID_BUY = { shares: 10, price: 180, amount: 1800 };

describe('the phone editor\'s payee suggestions', () => {
    const highlightedFaces = async (shell: 'desktop' | 'phone') => {
        open(shell, 'buy', VALID_BUY);
        await userEvent.type(screen.getByLabelText('Payee'), 'pay');
        const list = await screen.findByRole('listbox');
        const highlighted = within(list).getByRole('option', { name: 'Payee Alpha' });
        expect(highlighted).toHaveAttribute('aria-selected', 'true');
        expect(highlighted).not.toHaveClass('bg-accent-soft');
        return ['bg-surface-hover', 'text-text'].filter((c) => highlighted.classList.contains(c));
    };

    it('highlight the suggestion in the hover fill and the body text colour', async () => {
        expect(await highlightedFaces('phone')).toEqual(['bg-surface-hover', 'text-text']);
    });

    it('highlight it as the desktop\'s list does', async () => {
        expect(await highlightedFaces('desktop')).toEqual(['bg-surface-hover', 'text-text']);
    });
});

describe('the phone editor\'s segments', () => {
    it('fill the chosen one with the soft accent, as the desktop\'s segmented controls do', async () => {
        open('phone', 'transfer', { securityId: null, amount: 100 });
        await userEvent.click(rowOf(/^Transfer to \/ from/));
        const picker = await screen.findByRole('dialog', { name: 'Transfer to / from' });
        const group = within(picker).getByRole('group');
        const chosen = within(group).getAllByRole('button').find((b) => b.getAttribute('aria-pressed') === 'true')!;
        const other = within(group).getAllByRole('button').find((b) => b.getAttribute('aria-pressed') === 'false')!;

        render(<SegmentedControl label="Desktop" options={[{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }]} value="a" onChange={vi.fn()} />);
        const desktopChosen = screen.getByRole('button', { name: 'A' });
        const desktopOther = screen.getByRole('button', { name: 'B' });

        for (const c of ['bg-accent-soft', 'text-accent-soft-text']) {
            expect(desktopChosen).toHaveClass(c);
            expect(chosen).toHaveClass(c);
        }
        expect(chosen).not.toHaveClass('bg-accent');
        expect(chosen).toHaveClass('font-medium');
        expect(chosen).not.toHaveClass('font-semibold');
        expect(other).toHaveClass('text-text-muted');
        expect(desktopOther).toHaveClass('text-text-muted');
    });
});

describe('the phone editor\'s buttons', () => {
    it('set the touch button at the weight of the desktop\'s, taller and wider only', () => {
        render(<><Button variant="primary" size="touch">Touch</Button><Button variant="primary">Regular</Button></>);

        const touch = screen.getByRole('button', { name: 'Touch' });
        const regular = screen.getByRole('button', { name: 'Regular' });
        expect(touch).toHaveClass('font-medium');
        expect(touch).not.toHaveClass('font-semibold');
        expect(regular).toHaveClass('font-medium');
        expect(touch).toHaveClass('h-control-48px');
    });
});

describe('the phone editor\'s picker sheets', () => {
    it('draws the Security sheet\'s picked row medium in the accent, its create row the same, and the rule a hairline', async () => {
        stubbed().on('GET', /\/securities$/, [security(SECURITY_ID, 'FNDA', 'Fund A'), security(OTHER_SECURITY_ID, 'FNDB', 'Fund B')])
            .on('GET', /\/holdings$/, {
                accountId: BROKERAGE_ID, accountName: 'Brokerage A', currencyCode: 'USD',
                summary: { portfolioValue: 0, costBasis: 0, unrealizedGain: 0, percentChange: 0, cashBalance: 0, total: 0 },
                positions: [{ securityId: SECURITY_ID }],
            });
        open('phone', 'buy', { ...VALID_BUY, securityId: SECURITY_ID });

        await userEvent.click(rowOf(/^Security/));
        const picker = await screen.findByRole('dialog', { name: 'Security' });
        const picked = await within(picker).findByRole('button', { name: 'FNDA · Fund A' });
        await waitFor(() => expect(within(picker).getByRole('button', { name: 'FNDB · Fund B' }).closest('li'))
            .toHaveClass('border-t'));

        expect(within(picked).getByText('FNDA · Fund A')).toHaveClass('font-medium', 'text-accent');
        expect(within(picked).getByText('FNDA · Fund A')).not.toHaveClass('font-semibold');
        expect(within(picker).getByRole('button', { name: 'FNDB · Fund B' }).closest('li')).toHaveClass('border-border/60');
        expect(within(picker).getByRole('button', { name: 'FNDB · Fund B' }).closest('li')).not.toHaveClass('border-t-2');
    });

    it('draws the Tags sheet\'s checkboxes in the browser\'s own colour and an empty list subtle', async () => {
        stubbed().on('GET', /\/tags$/, [{ id: 't1', name: 'alpha', color: null, version: 1, usageCount: 0, transactionCount: 0 }]);
        open('phone', 'buy', VALID_BUY);
        await userEvent.click(rowOf(/Tags/));
        const picker = await screen.findByRole('dialog', { name: 'Tags' });

        const box = await within(picker).findByRole('checkbox', { name: 'alpha' });
        expect(box).not.toHaveClass('accent-accent');
    });

    it('prints the Tags sheet\'s empty list in the subtle colour', async () => {
        open('phone', 'buy', VALID_BUY);
        await userEvent.click(rowOf(/Tags/));
        const picker = await screen.findByRole('dialog', { name: 'Tags' });

        const empty = await within(picker).findByText(/No tags/i);
        expect(empty).toHaveClass('text-text-subtle');
    });

    it('prints the Action sheet\'s chosen label medium in the accent, not semibold', async () => {
        open('phone', 'buy', VALID_BUY);
        await userEvent.click(screen.getByRole('button', { name: /^Action/ }));
        const picker = await screen.findByRole('dialog', { name: 'Action' });

        const chosen = within(picker).getAllByRole('button').find((b) => b.getAttribute('aria-pressed') === 'true')!;
        const label = chosen.querySelector('.text-base')!;
        expect(label).toHaveClass('font-medium', 'text-accent');
        expect(label).not.toHaveClass('font-semibold');
    });

    it('prints the Category sheet\'s group headings as the other pickers do', async () => {
        open('phone', 'transfer', { securityId: null, amount: 100 });
        await userEvent.click(rowOf(/^Transfer to \/ from/));
        const picker = await screen.findByRole('dialog', { name: 'Transfer to / from' });

        const heading = within(picker).getAllByRole('listitem').find((li) => li.className.includes('uppercase'));
        expect(heading).toBeDefined();
        expect(heading).toHaveClass('tracking-wider', 'text-text-subtle', 'font-semibold');
    });
});

describe('the phone editor\'s picked mark', () => {
    /** The ✓ the register's Show menu prints beside its picked view: the desktop's own mark. */
    async function desktopMark() {
        render(<RegisterStatusMenu statusFilter="all" onChange={vi.fn()} counts={null} />);
        await userEvent.click(screen.getByRole('button', { name: /^Show:/ }));
        return within(screen.getByRole('listbox')).getByText('✓');
    }

    function expectDesktopMark(picked: HTMLElement, desktop: HTMLElement) {
        const mark = within(picked).getByText('✓');
        expect(mark).toHaveAttribute('aria-hidden', 'true');
        expect(mark.className).toBe(desktop.className);
        expect(picked.querySelector('svg')).toBeNull();
    }

    it('marks the Action sheet\'s picked row with the register menu\'s ✓, not an icon', async () => {
        const desktop = await desktopMark();
        open('phone', 'buy', VALID_BUY);
        await userEvent.click(screen.getByRole('button', { name: /^Action/ }));
        const picker = await screen.findByRole('dialog', { name: 'Action' });

        const picked = within(picker).getAllByRole('button').find((b) => b.getAttribute('aria-pressed') === 'true')!;
        expectDesktopMark(picked, desktop);
    });

    it('marks the Security sheet\'s picked row with the register menu\'s ✓, not an icon', async () => {
        const desktop = await desktopMark();
        stubbed().on('GET', /\/securities$/, [security(SECURITY_ID, 'FNDA', 'Fund A')]);
        open('phone', 'buy', { ...VALID_BUY, securityId: SECURITY_ID });
        await userEvent.click(rowOf(/^Security/));
        const picker = await screen.findByRole('dialog', { name: 'Security' });

        expectDesktopMark(await within(picker).findByRole('button', { name: 'FNDA · Fund A' }), desktop);
    });

    it('marks the Account and Category sheet\'s picked row with the register menu\'s ✓, not an icon', async () => {
        const desktop = await desktopMark();
        open('phone', 'transfer', { securityId: null, amount: 100, transferAccountId: CHECKING_ID });
        await userEvent.click(rowOf(/^Transfer to \/ from/));
        const picker = await screen.findByRole('dialog', { name: 'Transfer to / from' });

        const picked = within(picker).getByRole('button', { name: /Checking A/ });
        expect(picked).toHaveAttribute('aria-pressed', 'true');
        expectDesktopMark(picked, desktop);
    });
});

describe('the phone editor\'s merge candidates', () => {
    const CANDIDATE = {
        headerId: '00000000-0000-0000-0000-000000000bbb', version: 4, postedAt: '2026-05-01T00:00:00Z', dayDelta: -2,
        action: 'buy', derivedAction: null, securityTicker: 'FNDA', shares: 10, unitPrice: 180, amount: -1800,
        payee: 'Fund A purchase', counterpartyAccountId: null, counterpartyAccountName: null, origin: 'manual',
    };

    /** The candidate as `shell` draws it: its armed button and the part spans, by their text. */
    async function armed(shell: 'desktop' | 'phone') {
        stubbed().on('GET', /\/investment-transactions\/[^/]+\/merge-candidates$/, [CANDIDATE]);
        mountEditor(shell, 'USD', {
            mode: {
                kind: 'edit', conflict: editorConflictFixture, headerId: HEADER_ID, onSaved: vi.fn(), needsReview: true,
                initialDraft: draftOf('buy', { securityId: null }),
            },
        });
        const candidate = await screen.findByRole('button', { name: /Fund A purchase/ });
        await userEvent.click(candidate);
        expect(candidate).toHaveAttribute('aria-pressed', 'true');
        return candidate;
    }
    const PARTS = ['2026-05-01', 'Buy', 'Fund A purchase', 'FNDA', '10 sh', /1,800\.00$/] as const;
    const faces = (candidate: HTMLElement) => PARTS.map((text) => within(candidate).getByText(text).className);

    it('draw each part in the faces of the desktop chip\'s', async () => {
        const phone = faces(await armed('phone'));
        cleanup();
        const desktop = faces(await armed('desktop'));

        expect(phone).toEqual(desktop);
    });

    it('print an armed card in the accent, as the desktop\'s selected chip is', async () => {
        const phone = await armed('phone');
        cleanup();
        const desktop = await armed('desktop');

        expect(desktop).toHaveClass('border-accent', 'bg-accent-soft', 'text-accent');
        expect(phone).toHaveClass('border-accent', 'bg-accent-soft', 'text-accent');
        expect(phone).not.toHaveClass('text-text');
    });
});

describe('the phone editor\'s fields', () => {
    it('sets no action\'s amount block in the desktop\'s faces: subtle caption in capitals, a subtle sentence', () => {
        open('phone', null, { amount: -250 });

        const block = within(sheet()).getByText('Amount').parentElement!;
        expect(within(sheet()).getByText('Amount')).toHaveClass('uppercase', 'tracking-wide', 'text-text-subtle');
        expect(within(sheet()).getByText(/pick an action to see its fields/)).toHaveClass('text-text-subtle');
        expect(block).not.toHaveClass('text-text-muted');
    });

    it('sets the currency symbol larger than the desktop\'s, for the phone\'s larger text, and leaves the desktop\'s alone', () => {
        const symbolOf = () => (screen.getByLabelText('Amount') as HTMLInputElement).parentElement!
            .querySelector('[data-money-affix]')!;

        const phone = open('phone', 'buy', VALID_BUY);
        expect(symbolOf()).toHaveClass('text-base', 'font-mono', 'text-text-subtle');
        expect(symbolOf()).not.toHaveClass('text-xs');
        phone.unmount();

        open('desktop', 'buy', VALID_BUY);
        expect(symbolOf()).toHaveClass('text-xs', 'font-mono', 'text-text-subtle');
        expect(symbolOf()).not.toHaveClass('text-base');
    });
});

describe('the phone editor\'s footer', () => {
    it('prints the summary\'s detail in the text face and its figure in the mono face', async () => {
        open('phone', 'buy', VALID_BUY);

        const detail = await screen.findByText(/sh/, { selector: 'p.text-text-muted' });
        expect(detail).not.toHaveClass('font-mono');
        const figure = within(sheet()).getAllByText(/1,800\.00/).find((e) => e.classList.contains('font-mono'));
        expect(figure).toHaveClass('tabular-nums');
    });
});
