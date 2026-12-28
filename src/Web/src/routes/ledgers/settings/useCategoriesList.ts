import { useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { fetchAccounts, fetchCategories } from '@/lib/api';
import type { CategoryNode } from '@/lib/types';
import { buildAccountPathMap } from '@/lib/accountPath';

import { normalizeQuery } from '../structure/rowStyles';
import { buildForest, categoryIdsMatching, flattenForest } from './categoryTree';
import { SECTION_KINDS } from './categoryTotals';

/**
 * The Categories list's read model: the categories and the ledger's accounts, the search and "Show
 * inactive" the list is narrowed by, what a search keeps, the full path of a category, and the order
 * its rows are drawn in. The desktop panel and the phone's list both read it, so the two cannot come
 * to show different rows for the same search.
 */
export function useCategoriesList(ledgerId: string) {
    const [showInactive, setShowInactive] = useState(false);
    const [query, setQuery] = useState('');

    const categoriesQuery = useQuery({
        queryKey: ['categories', ledgerId, showInactive],
        queryFn: () => fetchCategories(ledgerId, { includeInactive: showInactive }),
        // Ticking "Show inactive" changes the key. Keeping the rows already drawn until the new
        // ones land means the list does not blink to a skeleton and the toolbar, with the box the
        // reader is standing on, is not disabled under them.
        placeholderData: keepPreviousData,
    });
    // The dialogs' parent / merge-target pickers reuse AccountCategoryPicker,
    // which wants the full ledger account list (it builds parent-name
    // qualifiers + filters via isEligible).
    const accountsQuery = useQuery({
        queryKey: ['accounts', ledgerId],
        queryFn: () => fetchAccounts(ledgerId),
    });
    const categories = useMemo(() => categoriesQuery.data?.categories ?? [], [categoriesQuery.data]);
    const accounts = useMemo(() => accountsQuery.data ?? [], [accountsQuery.data]);
    // A category has no currency of its own: its lines carry the paying account's
    // (ADR-0109 D9). Every figure here is converted into the ledger's reporting currency
    // (ADR-0114 D7), which the categories read carries beside the rows, as the budget
    // month does, so a figure never waits on another read and never wears a code stored
    // on a category.
    const ledgerCurrency = useMemo(
        () => (categoriesQuery.data === undefined ? null : { code: categoriesQuery.data.currencyCode }),
        [categoriesQuery.data],
    );

    // The TREE below keeps its bare leaf names — indentation is the answer there.
    // These paths are for everything that leaves the tree: the confirm dialogs,
    // and the tooltip and screen-reader label on each row. That label matters
    // more than it looks: the list is not an ARIA tree (no role="tree", no
    // aria-level), so the indentation is purely visual and a screen reader gets
    // no ancestry at all without it.
    const categoryPaths = useMemo(() => buildAccountPathMap(accounts), [accounts]);
    const pathOf = (node: CategoryNode) => categoryPaths.get(node.id) ?? node.name;

    // What a search keeps: the categories that match and every ancestor of one, so a match is
    // never shown without the path to it. Null when nothing is being searched for.
    const q = normalizeQuery(query);
    const visible = useMemo(
        () => (q === '' ? null : categoryIdsMatching(categories, q)),
        [categories, q],
    );
    const shown = useMemo(
        () => (visible === null ? categories : categories.filter((c) => visible.has(c.id))),
        [categories, visible],
    );

    // The ids in the order the rows are drawn (each kind's tree, kind by kind), which is the
    // order focus walks when a row is removed (ADR-0023 §L).
    const drawnOrder = useMemo(
        () => SECTION_KINDS.flatMap((kind) =>
            flattenForest(buildForest(shown.filter((c) => c.categoryKind === kind))).map((r) => r.node.id)),
        [shown],
    );

    return {
        categoriesQuery,
        categories, accounts,
        ledgerCurrency,
        pathOf,
        showInactive, setShowInactive,
        query, setQuery,
        /** The ids a search kept, or null when nothing is searched for. */
        visible,
        /** The categories to draw: all of them, or what a search kept. */
        shown,
        drawnOrder,
        failed: categoriesQuery.isError,
        loading: categoriesQuery.isPending,
    };
}
