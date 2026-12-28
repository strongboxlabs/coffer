import type { ReactNode } from 'react';
import { useNavigate, useParams, useRouter, useRouterState, useSearch } from '@tanstack/react-router';

import { useEffectiveLedger } from '@/components/useEffectiveLedger';
import { useHideRail } from '@/lib/shellChrome';

import { PhoneFieldScope } from '../../phone/PhoneFieldScope';
import { PhoneSectionPage } from '../../phone/PhoneSectionPage';
import { SETTINGS_TABS, coerceSettingsTab, type SettingsTab } from '../settingsTabs';
import { ActivityPhone } from './ActivityPhone';
import { BankFeedsPhone } from './BankFeedsPhone';
import { ExchangeRatesPhone } from './ExchangeRatesPhone';
import { GeneralPhone } from './GeneralPhone';
import { ImportLayoutsPhone } from './ImportLayoutsPhone';
import { MembersPhone } from './MembersPhone';
import { NotificationsPhone } from './NotificationsPhone';
import { QuotesPhone } from './QuotesPhone';
import { SettingsIndex } from './SettingsIndex';
import { SnapshotsPhone } from './SnapshotsPhone';

/**
 * A ledger's Settings on a phone (ADR-0135 D1): an index of nine sections, each its own page. It is the
 * registry the sections hang from: the index while the address names no `tab` and no `check`, a section
 * otherwise. The rail is hidden and the page records the ledger as the last one opened, as the rail
 * does on the desktop, which is not drawn here.
 *
 * Every shipped link keeps landing where it meant to: `tab=` names a section (`feeds`, `notifications`,
 * `activity`, `rates`, `quotes`, `general`, and the rest), and `check=true` with no tab is General, which
 * runs the check once on arrival, as the desktop's does. A tab wins over `check`, as it does there. A
 * link that names no tab (the Overview's "Settings") lands on the index.
 *
 * A section's title bar carries the back chevron and the crumb `Settings / <Section>`; the back
 * chevron follows the history rule (ADR-0135 D1): a section the index opened carries a `fromIndex`
 * marker in the history state, and the chevron steps back to that index entry; a section reached any
 * other way (a link, an address, a link from another section) replaces itself with the index. Either way
 * the history never holds two index entries in a row.
 */
export function SettingsPhone() {
    useHideRail();
    // The rail is what remembers the last ledger on the desktop, and it is not drawn here: the same
    // hook writes the memory, so a reload of the tab comes back to this ledger.
    useEffectiveLedger();
    const search = useSearch({ strict: false }) as { tab?: string; check?: boolean };

    if (search.tab === undefined && search.check !== true) return <SettingsIndexPage />;
    return <SettingsSection tab={coerceSettingsTab(search.tab)} />;
}

/** The index, with the marker a section reads to know the index opened it. */
function SettingsIndexPage() {
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const navigate = useNavigate();
    return (
        <SettingsIndex
            onOpen={(tab) => void navigate({
                to: '/ledgers/$ledgerId/settings',
                params: { ledgerId },
                search: { tab },
                state: { fromIndex: true },
            })}
        />
    );
}

function SettingsSection({ tab }: { tab: SettingsTab }) {
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const router = useRouter();
    const navigate = useNavigate();
    const fromIndex = useRouterState({ select: (s) => s.location.state.fromIndex === true });
    const onBack = () => {
        if (fromIndex) router.history.back();
        else void navigate({ to: '/ledgers/$ledgerId/settings', params: { ledgerId }, search: {}, replace: true });
    };
    const label = SETTINGS_TABS.find((t) => t.id === tab)?.label ?? tab;
    return (
        <PhoneFieldScope>
            <PhoneSectionPage
                trail={[
                    { label: 'Settings', to: { to: '/ledgers/$ledgerId/settings', params: { ledgerId } } },
                    { label },
                ]}
                onBack={onBack}
            >
                {sectionBody(tab)}
            </PhoneSectionPage>
        </PhoneFieldScope>
    );
}

/** What each section draws; every one is the desktop tab's other drawing over the same hooks. */
function sectionBody(tab: SettingsTab): ReactNode {
    switch (tab) {
        case 'general':
            return <GeneralPhone />;
        case 'members':
            return <MembersPhone />;
        case 'snapshots':
            return <SnapshotsPhone />;
        case 'feeds':
            return <BankFeedsPhone />;
        case 'quotes':
            return <QuotesPhone />;
        case 'rates':
            return <ExchangeRatesPhone />;
        case 'notifications':
            return <NotificationsPhone />;
        case 'activity':
            return <ActivityPhone />;
        case 'layouts':
            return <ImportLayoutsPhone />;
    }
}
