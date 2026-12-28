import { useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';

import { fetchAccounts } from '@/lib/api';
import type { AccountSummary } from '@/lib/types';
import { errorMessage } from '@/lib/errorMessage';
import { useLedgerRole } from '@/lib/useLedgerRole';
import { todayInputValue } from '@/lib/dates';
import type { ModalPlacement } from '@/components/ui/Modal';

import { useOverview } from '../home/queries';
import { matchesQuery, normalizeQuery } from '../structure/rowStyles';
import { useSetActive } from '../structure/useSetActive';
import type { AccountsSearch } from './accountsSearch';

// The Accounts tab's list model (ADR-0050, ADR-0111), apart from how it is drawn: the reads,
// the groups, the search, the balances, the `?edit=` link, and the Deactivate and Reactivate
// actions. The desktop page and the phone's Accounts tab draw the same hook.

// Display order + labels for the type sections. Real accounts only —
// categories are NOT managed here; they get their own tab (ADR-0050).
export const ACCOUNT_GROUPS: ReadonlyArray<{ type: string; label: string }> = [
    { type: 'bank', label: 'Banking' },
    { type: 'credit_card', label: 'Credit cards' },
    { type: 'investment', label: 'Investments' },
    { type: 'asset', label: 'Assets' },
    { type: 'liability', label: 'Liabilities' },
    { type: 'loan', label: 'Loans' },
];
const REAL_TYPES: ReadonlySet<string> = new Set(ACCOUNT_GROUPS.map((g) => g.type));

/** The account editor's target: a new account, or an existing one. */
export type EditorTarget = { mode: 'create' } | { mode: 'edit'; account: AccountSummary };

export function useAccountsList(ledgerId: string, conflictPlacement: ModalPlacement = 'centred') {
    const navigate = useNavigate();
    const { canEdit } = useLedgerRole(ledgerId);
    const [editor, setEditor] = useState<EditorTarget | null>(null);
    const [showInactive, setShowInactive] = useState(false);
    const [query, setQuery] = useState('');
    const [deactivating, setDeactivating] = useState<AccountSummary | null>(null);
    const setActive = useSetActive(ledgerId, conflictPlacement);

    // `?edit=<id>` opens that account's editor, as the row's Edit… does: a link elsewhere
    // (the consistency check's advisories) names the account whose figure or currency it
    // is about, inactive or not. The param holds the dialog open, so closing it clears
    // the param, and Back does not reopen it. An id that names no account this tab
    // edits opens nothing and says nothing, and for a viewer it opens nothing either.
    const search = useSearch({ strict: false }) as AccountsSearch;
    const linkedQuery = useQuery({
        queryKey: ['accounts', ledgerId, { includeInactive: true }],
        queryFn: () => fetchAccounts(ledgerId, { includeInactive: true }),
        enabled: canEdit && search.edit !== undefined,
    });
    const linked = canEdit && search.edit !== undefined
        ? linkedQuery.data?.find((a) => a.id === search.edit && REAL_TYPES.has(a.accountType) && !a.isSystem) ?? null
        : null;
    // The tab has no other search to keep, so clearing it is clearing the param.
    const closeLinked = () => void navigate({ to: '.', search: {}, replace: true });

    const accountsQuery = useQuery({
        queryKey: ['accounts', ledgerId, { includeInactive: showInactive }],
        queryFn: () => fetchAccounts(ledgerId, { includeInactive: showInactive }),
        // Ticking "Show inactive" changes the key. Keeping the rows already drawn until the new
        // ones land means the list does not blink to a skeleton and the toolbar, with the box the
        // reader is standing on, is not disabled under them.
        placeholderData: keepPreviousData,
    });

    // Balances come from the overview the Home screen reads. The tab
    // does not wait on it: until it lands, or if it fails, rows simply carry no figure.
    const overview = useOverview(ledgerId, todayInputValue()).data;
    const balanceOf = useMemo(
        () => new Map((overview?.accountGroups ?? []).flatMap((g) => g.accounts).map((a) => [a.id, a])),
        [overview],
    );

    // The accounts read also carries every category; this tab lists the real accounts.
    const accounts = useMemo<AccountSummary[]>(
        () => (accountsQuery.data ?? []).filter((a) => REAL_TYPES.has(a.accountType)),
        [accountsQuery.data],
    );
    const q = normalizeQuery(query);
    const groups = useMemo(
        () => ACCOUNT_GROUPS
            .map((g) => ({
                ...g,
                rows: accounts.filter((a) =>
                    a.accountType === g.type && matchesQuery(q, a.name, a.institutionName, a.currencyCode)),
            }))
            .filter((g) => g.rows.length > 0),
        [accounts, q],
    );

    const openRegister = (a: AccountSummary) => void navigate({
        to: '/ledgers/$ledgerId/accounts/$accountId',
        params: { ledgerId, accountId: a.id },
    });
    // The version the list holds when the action is taken: the row a menu opened on may
    // be older than the list now, which a refetch has since replaced.
    const versionNow = (a: AccountSummary): number => accounts.find((x) => x.id === a.id)?.version ?? a.version;

    const askDeactivate = (a: AccountSummary) => { setActive.reset(); setDeactivating(a); };
    const cancelDeactivate = () => { setActive.reset(); setDeactivating(null); };
    // The question keeps the version of the row it was asked about, whatever the list holds
    // when it is answered.
    const confirmDeactivate = () => {
        if (deactivating === null) return;
        setActive.mutate(
            { accountId: deactivating.id, active: false, version: deactivating.version },
            { onSuccess: () => setDeactivating(null) },
        );
    };
    const reactivate = (a: AccountSummary) =>
        setActive.mutate({ accountId: a.id, active: true, version: versionNow(a) });

    return {
        canEdit,
        // What the list shows.
        accounts, groups, balanceOf,
        loading: accountsQuery.isPending,
        failed: accountsQuery.isError,
        /** What the failed read says; read only while `failed`. */
        loadError: errorMessage(accountsQuery.error, 'Could not load accounts.'),
        reload: () => void accountsQuery.refetch(),
        // The toolbar's two controls.
        query, setQuery, showInactive, setShowInactive,
        // The editor, opened by New account, a row's Edit… or the `?edit=` link.
        editor,
        openCreate: () => setEditor({ mode: 'create' }),
        openEdit: (account: AccountSummary) => setEditor({ mode: 'edit', account }),
        closeEditor: () => setEditor(null),
        linked, closeLinked,
        // The row actions.
        openRegister,
        /** Reactivating asks nothing, so it has no dialog to say it failed in. */
        reactivateError: setActive.isError && setActive.variables?.active === true
            ? errorMessage(setActive.error, 'Could not reactivate the account.')
            : null,
        reactivate,
        deactivating,
        deactivateConfirming: setActive.isPending,
        deactivateError: setActive.isError ? errorMessage(setActive.error, 'Could not deactivate the account.') : null,
        askDeactivate, cancelDeactivate, confirmDeactivate,
        /** The stale-version dialog: render it once, beside the list. */
        conflictDialog: setActive.dialog,
    };
}
