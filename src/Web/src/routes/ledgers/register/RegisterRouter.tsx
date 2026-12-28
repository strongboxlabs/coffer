import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';

import { fetchAccounts } from '@/lib/api';
import { useLayoutMode } from '@/lib/layoutMode';
import { writeLaunchRegister } from '@/lib/launchRegister';
import type { AccountSummary } from '@/lib/types';

import { BankRegisterPage } from './bank/BankRegisterPage';
import { BankRegisterPhone } from './bank/phone/BankRegisterPhone';
import { InvestmentRegisterPage } from './investment/InvestmentRegisterPage';
import { InvestmentRegisterPhone } from './investment/phone/InvestmentRegisterPhone';
import { PhoneRegisterLoading } from './investment/phone/PhoneRegisterLoading';

/**
 * Thin dispatcher that picks the right register page by account
 * type (ADR-0030 §3) and by layout (ADR-0132, ADR-0134). Investment accounts get the dedicated
 * <c>InvestmentRegisterPage</c> (<c>InvestmentRegisterPhone</c> on a phone); every other
 * account type (bank / credit / cash / asset / liability / loan / category) uses
 * <c>BankRegisterPage</c> (<c>BankRegisterPhone</c> on a phone).
 */
export function RegisterRouter() {
    const { ledgerId, accountId } = useParams({ strict: false }) as {
        ledgerId: string;
        accountId: string;
    };

    // Fetch the full account universe (incl. inactive) so routing resolves
    // ANY account — an inactive investment account must still reach the
    // investment register, not fall through to the bank one. Same
    // includeInactive key the register pages + the sidebar's "show inactive"
    // query use, so they share one cache entry (no extra fetch).
    const accountsQuery = useQuery({
        queryKey: ['accounts', ledgerId, { includeInactive: true }],
        queryFn: () => fetchAccounts(ledgerId, { includeInactive: true }),
        staleTime: 60_000,
    });

    const { layout } = useLayoutMode();

    const accounts: readonly AccountSummary[] = accountsQuery.data ?? [];
    const account = accounts.find((a) => a.id === accountId) ?? null;

    // Remember the investment register being shown, in either layout, so an installed
    // Coffer can open on it (/launch, lib/launchRegister.ts). Here rather than in the two
    // pages because this is the one place that knows the account is an investment account
    // and has chosen to draw it; a bank register writes nothing. A closed account is shown
    // (this page deliberately opens one) but not remembered: /launch opens only what the rail
    // lists, and the rail hides a closed account, so remembering one would replace a register
    // the launch could have opened with one it always refuses.
    const rememberable = account?.accountType === 'investment' && account.isActive;
    useEffect(() => {
        if (rememberable) writeLaunchRegister(ledgerId, accountId);
    }, [rememberable, ledgerId, accountId]);

    // `key={accountId}` forces a fresh mount per account. Navigating between
    // two same-domain accounts (bank→bank, investment→investment) keeps the
    // same component type at this position, so without a key React would
    // RE-USE the instance and its per-account state would leak across the
    // switch — most visibly the windowed-register seek anchor (a date-timeline
    // jump in account A would then load account B anchored on A's header, which
    // doesn't exist in B → empty register). Remounting resets the whole page
    // (window, anchor, selection, editing) cleanly — each account is its own
    // register view.
    if (account?.accountType === 'investment') {
        // The phone layout draws an investment account as its own page, a separate
        // drawing over the same hook.
        return layout === 'phone'
            ? <InvestmentRegisterPhone key={accountId} />
            : <InvestmentRegisterPage key={accountId} />;
    }
    // A phone that does not yet know the account's type waits: the investment and the bank
    // pages are each the phone's to draw, so neither may flash in the other's place.
    if (layout === 'phone' && account === null && accountsQuery.isPending) {
        return <PhoneRegisterLoading />;
    }
    return layout === 'phone'
        ? <BankRegisterPhone key={accountId} />
        : <BankRegisterPage key={accountId} />;
}
