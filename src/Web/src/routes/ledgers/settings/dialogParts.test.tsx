import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import type { CategoryNode, TagDto } from '@/lib/types';
import { LEDGER_ID, renderInRouter, testQueryClient } from '../structure/structureTestFixtures';
import { categoryDeleteFacts } from './categoryDeleteFacts';
import { CategoryDeleteBody, MergeRefusalText } from './categoryDialogParts';
import { TagDeleteBody } from './TagDeleteBody';

// The words the delete confirms and the merge refusal say, shared by the desktop's dialogs and the phone's
// sheets. Every name is invented.

const category = (over: Partial<CategoryNode>): CategoryNode => ({
    id: 'c1', name: 'Category A', parentId: null, isSystem: false, isActive: true, categoryKind: 'expense',
    version: 1, transactionCount: 0, childCount: 0, total: 0, ...over,
}) as CategoryNode;

describe('categoryDeleteFacts', () => {
    it('is a danger confirm named for the full path when the category is empty', () => {
        expect(categoryDeleteFacts(category({}), 'Category A/Category A1')).toEqual({
            inUse: false, variant: 'danger', title: 'Delete “Category A/Category A1”?', confirmLabel: 'Delete',
            txns: 0, kids: 0,
        });
    });

    it.each([
        ['transactions', { transactionCount: 2 }],
        ['sub-categories', { childCount: 1 }],
        ['both', { transactionCount: 1, childCount: 3 }],
    ])('is a neutral "Can’t delete" that offers a merge when it still has %s', (_name, over) => {
        const facts = categoryDeleteFacts(category(over), 'Category A');
        expect(facts.inUse).toBe(true);
        expect(facts.variant).toBe('neutral');
        expect(facts.title).toBe('Can’t delete “Category A”');
        expect(facts.confirmLabel).toBe('Merge instead…');
    });
});

describe('CategoryDeleteBody', () => {
    it('says what an in-use category still holds, singular and plural', () => {
        const { container, rerender } = render(
            <CategoryDeleteBody node={category({ transactionCount: 1, childCount: 1 })} error={null} />);
        expect(container.textContent).toBe(
            'It still has 1 transaction and 1 sub-category, so deleting it would orphan them. '
            + 'Merge it into another category to fold those in.');
        rerender(<CategoryDeleteBody node={category({ transactionCount: 2 })} error={null} />);
        expect(container.textContent).toBe(
            'It still has 2 transactions, so deleting it would orphan them. '
            + 'Merge it into another category to fold those in.');
        rerender(<CategoryDeleteBody node={category({ childCount: 2 })} error={null} />);
        expect(container.textContent).toContain('It still has 0 transactions and 2 sub-categories,');
    });

    it('says an empty category\'s budget targets go with it, and prints a failure as an alert', () => {
        const { container } = render(<CategoryDeleteBody node={category({})} error="Could not delete the category." />);
        expect(container.textContent).toContain(
            'This permanently deletes the category. It has no transactions or sub-categories, '
            + 'and any budget targets set on it go with it.');
        expect(screen.getByRole('alert')).toHaveTextContent('Could not delete the category.');
    });

    it('prints no alert without a failure', () => {
        render(<CategoryDeleteBody node={category({})} error={null} />);
        expect(screen.getByText(/This permanently deletes the category/)).toBeInTheDocument();
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

describe('MergeRefusalText', () => {
    it('prints a plain refusal as it is', () => {
        const { container } = render(<MergeRefusalText refusal={{ kind: 'text', message: 'Not allowed.' }} ledgerId={LEDGER_ID} />);
        expect(container.textContent).toBe('Not allowed.');
    });

    it('names the month and the pair for a missing rate, and links to where to add it', async () => {
        renderInRouter(
            <MergeRefusalText
                refusal={{
                    kind: 'rate',
                    missing: { fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-01-05', reason: 'rate_unavailable' },
                }}
                ledgerId={LEDGER_ID}
            />,
            testQueryClient(),
        );
        const text = (await screen.findByText(/Nothing was merged/)).textContent!;
        expect(text).toContain('budget target for January 2026');
        expect(text).toContain('one in EUR and one in USD');
        expect(text).toContain('no EUR to USD rate for');
        expect(text).toContain('Add that rate, then merge again.');
        expect(screen.getByRole('link')).toBeInTheDocument();
    });
});

describe('TagDeleteBody', () => {
    const tag = (over: Partial<TagDto>): TagDto => ({
        id: 't1', name: 'Tag A', color: null, version: 1, usageCount: 0, transactionCount: 0, ...over,
    });

    it('says a tag on transactions the registers show is removed from them, and they are kept', () => {
        const { container, rerender } = render(<TagDeleteBody tag={tag({ transactionCount: 1, usageCount: 1 })} error={null} />);
        expect(container.textContent).toContain('This tag is on 1 transaction; deleting it removes it from it (the transactions themselves are kept).');
        rerender(<TagDeleteBody tag={tag({ transactionCount: 3, usageCount: 3 })} error={null} />);
        expect(container.textContent).toContain('This tag is on 3 transactions; deleting it removes it from them');
        expect(container.textContent).toContain('shows the other side’s as inherited.');
    });

    it('says what a tag no register shows is still on', () => {
        const { container } = render(<TagDeleteBody tag={tag({ usageCount: 2 })} error={null} />);
        expect(container.textContent).toContain('No register shows this tag on a transaction.');
        expect(container.textContent).toContain('on reminders, or behind a line’s own tags');
    });

    it('says an unused tag is deleted outright, and prints a failure as an alert', () => {
        const { container } = render(<TagDeleteBody tag={tag({})} error="Could not delete the tag." />);
        expect(container.textContent).toContain('This permanently deletes the tag. It isn’t used on any transaction.');
        expect(screen.getByRole('alert')).toHaveTextContent('Could not delete the tag.');
    });
});
