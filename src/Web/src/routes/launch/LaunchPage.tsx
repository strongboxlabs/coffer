import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';

import { fetchAccounts, fetchVisibleLedgers } from '@/lib/api';
import { isRailAccount } from '@/lib/accountTree';
import { readLaunchRegister } from '@/lib/launchRegister';
import { MainArea, MainPane } from '@/components/ui/SidebarLayout';

/**
 * /launch: where an installed Coffer opens (the manifest's start_url). It goes to the
 * investment register the reader last had open on this browser (lib/launchRegister.ts), and
 * to the ledger list when there is none or it can no longer be opened.
 *
 * "Can be opened" is the rail's own rule, so a launch never lands somewhere the reader
 * could not have clicked to: the ledger is in their visible list, and the account is in it,
 * is an investment account, is one the rail lists (not a system row), and is open (the rail
 * hides a closed account unless "Show inactive" is on).
 *
 * The move REPLACES this entry, so Back leaves Coffer for wherever the reader came from
 * instead of landing on a launch that bounces them forward again. A memory that cannot be
 * used (a fetch failed, the account was closed) is left in place: it may be good next time.
 * It is the writer's to replace, and sign-out's to clear.
 */
export function LaunchPage() {
    const navigate = useNavigate();
    // Read once: the destination is chosen from what was remembered when the app opened.
    const [remembered] = useState(readLaunchRegister);

    // The same keys, and the same includeInactive list, the rail and the register read, so the
    // register opens on a cache this page has already filled.
    const ledgersQuery = useQuery({
        queryKey: ['ledgers'],
        queryFn: fetchVisibleLedgers,
        enabled: remembered !== null,
        retry: false,
    });
    const ledgerListed = remembered !== null && (ledgersQuery.data?.some((l) => l.id === remembered.ledgerId) ?? false);
    const accountsQuery = useQuery({
        queryKey: ['accounts', remembered?.ledgerId, { includeInactive: true }],
        queryFn: () => fetchAccounts(remembered!.ledgerId, { includeInactive: true }),
        enabled: ledgerListed,
        retry: false,
    });

    // What it has decided: null while it is still waiting on an answer.
    let target: 'register' | 'home' | null = null;
    if (remembered === null) target = 'home';
    else if (ledgersQuery.isError) target = 'home';
    else if (ledgersQuery.isSuccess && !ledgerListed) target = 'home';
    else if (accountsQuery.isError) target = 'home';
    else if (accountsQuery.isSuccess) {
        const account = accountsQuery.data.find((a) => a.id === remembered!.accountId);
        target = account !== undefined
            && isRailAccount(account)
            && account.accountType === 'investment'
            && account.isActive
            ? 'register'
            : 'home';
    }

    // StrictMode runs effects twice on mount; one move is enough.
    const moved = useRef(false);
    useEffect(() => {
        if (target === null || moved.current) return;
        moved.current = true;
        if (target === 'register') {
            void navigate({
                to: '/ledgers/$ledgerId/accounts/$accountId',
                params: { ledgerId: remembered!.ledgerId, accountId: remembered!.accountId },
                replace: true,
            });
        } else {
            void navigate({ to: '/', replace: true });
        }
    }, [target, navigate, remembered]);

    return (
        <MainArea>
            <MainPane>
                <p role="status" className="text-sm text-text-subtle">Loading…</p>
            </MainPane>
        </MainArea>
    );
}
