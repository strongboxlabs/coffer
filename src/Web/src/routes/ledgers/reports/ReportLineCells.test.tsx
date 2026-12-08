import { describe, expect, it } from 'vitest';
import { render, within } from '@testing-library/react';

import { buildAccountNameMap, buildAccountPathMap } from '@/lib/accountPath';

import { LineCategory } from './ReportLineCells';
import { ACCOUNT_A, SAVINGS_C, account, line } from './reportLinesTestFixtures';

// A line's category cell as both places draw it: inline in the Transactions report,
// stacked in the drill panel. A transfer the server sends with no other side (a
// brokerage's buy or sell, whose other side is its own Holdings account) shows the
// register's empty slot in each, never a "Transfer →" or "Transfer ←" naming nothing.
// Every name and figure is invented.

const PLACES = [['the Transactions report', true], ['the drill panel', false]] as const;

describe('LineCategory', () => {
    it.each(PLACES)('shows a transfer that names no other side as the empty slot in %s', (_, inline) => {
        const noOtherSide = line({
            kind: 'Transfer', accountId: ACCOUNT_A, counterpartyAccountId: null, counterpartyAccountName: null,
            amount: -250, convertedAmount: -250,
        });
        const { container } = render(
            <LineCategory line={noOtherSide} paths={new Map()} names={new Map()} systemIds={new Set()} inline={inline} />,
        );
        expect(container).toHaveTextContent(/^—$/);
    });

    it.each(PLACES)('names the account on a transfer\'s other side, the way the money went, in %s', (_, inline) => {
        const out = line({
            kind: 'Transfer', counterpartyAccountId: SAVINGS_C, counterpartyAccountName: 'Savings C',
            amount: -250, convertedAmount: -250,
        });
        const { container } = render(
            <LineCategory
                line={out}
                paths={new Map([[SAVINGS_C, 'Savings C']])}
                names={new Map([[SAVINGS_C, 'Savings C']])}
                systemIds={new Set()}
                inline={inline}
            />,
        );
        expect(container).toHaveTextContent(/^Transfer → Savings C$/);
    });
});

// The server names a line's other side by its whole path, joined with "/" (a drill's
// line by the category tree, a Transactions report's by the view's account_path). The
// cell cuts a long one from its parents, keeping the category's own name whole, and the
// own name is the ledger's, never a piece of the path cut at a "/": a name may hold one.
describe('LineCategory under a path', () => {
    const PARENT = 'cat-0000-p';
    const CHILD = 'cat-0000-q';
    const BANK = 'acct-0000-p';
    const SUB = 'acct-0000-q';
    const LEDGER_ACCOUNTS = [
        account(PARENT, 'Category A', { accountType: 'category', categoryKind: 'expense' }),
        // Its own name holds the separator.
        account(CHILD, 'Part 1/Part 2', { accountType: 'category', categoryKind: 'expense', parentId: PARENT }),
        account(BANK, 'Account P'),
        account(SUB, 'Account Q', { parentId: BANK }),
    ];
    const paths = buildAccountPathMap(LEDGER_ACCOUNTS);
    const names = buildAccountNameMap(LEDGER_ACCOUNTS);

    it.each(PLACES)('gives the parents way first and keeps the category\'s own name whole in %s', (_, inline) => {
        const sub = line({ counterpartyAccountId: CHILD, counterpartyAccountName: 'Category A/Part 1/Part 2' });
        const { container } = render(
            <LineCategory line={sub} paths={paths} names={names} systemIds={new Set()} inline={inline} />,
        );
        const name = within(container).getByTitle('Category A/Part 1/Part 2');
        expect(name).toHaveTextContent(/^Category A\/Part 1\/Part 2$/);
        expect(within(name).getByText('Category A')).toHaveClass('truncate');
        expect(within(name).getByText('/Part 1/Part 2')).toHaveClass('shrink-0');
    });

    it('puts a transfer\'s direction in front of the parents, the account\'s own name kept whole', () => {
        const out = line({ kind: 'Transfer', counterpartyAccountId: SUB, counterpartyAccountName: 'Account P/Account Q', amount: -250 });
        const { container } = render(
            <LineCategory line={out} paths={paths} names={names} systemIds={new Set()} inline />,
        );
        const name = within(container).getByTitle('Transfer → Account P/Account Q');
        expect(within(name).getByText('Transfer → Account P')).toHaveClass('truncate');
        expect(within(name).getByText('/Account Q')).toHaveClass('shrink-0');
    });

    it('shows the server\'s whole name as one until the ledger\'s accounts are read', () => {
        const sub = line({ counterpartyAccountId: CHILD, counterpartyAccountName: 'Category A/Part 1/Part 2' });
        const { container } = render(
            <LineCategory line={sub} paths={undefined} names={undefined} systemIds={new Set()} />,
        );
        const name = within(container).getByTitle('Category A/Part 1/Part 2');
        expect(name).toHaveTextContent(/^Category A\/Part 1\/Part 2$/);
        expect(name).toHaveClass('truncate');
        expect(container.querySelector('[data-group-path]')).toBeNull();
    });
});
