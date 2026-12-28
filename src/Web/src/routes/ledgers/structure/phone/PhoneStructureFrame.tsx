import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useParams } from '@tanstack/react-router';

import { useEffectiveLedger } from '@/components/useEffectiveLedger';
import { MainArea } from '@/components/ui/SidebarLayout';
import { useHideRail } from '@/lib/shellChrome';
import { useLedgerRole } from '@/lib/useLedgerRole';

import { GoToMenu } from '../../phone/GoToMenu';
import { PhoneFieldScope } from '../../phone/PhoneFieldScope';
import { StackedTabs, type StackedTab } from '../../phone/StackedTabs';
import { PhoneTitleBar } from '../../register/investment/phone/PhoneControls';
import { useStructureTabCounts } from '../useStructureTabCounts';
import { StructureScrollContext } from './StructureScroll';

/** The three tabs, in the desktop's order and words. */
export type StructureTab = 'accounts' | 'categories' | 'tags';

const TABS: ReadonlyArray<{ id: StructureTab; label: string }> = [
    { id: 'accounts', label: 'Accounts' },
    { id: 'categories', label: 'Categories' },
    { id: 'tags', label: 'Tags' },
];

/**
 * The phone's Structure page around the tab that is open (ADR-0135, the phone Structure page; ADR-0111): the title bar with
 * the Menu button and "Structure", the desktop's "View only" chip at its right for a reader who
 * cannot edit, the three tabs as one full-width stacked control with each count under its label,
 * and the page's one scrolling region holding the tab (`children`). Accounts, Categories and Tags
 * are one page on the desktop, so they share one frame here, and a tab is only its own list.
 *
 * A tap on a tab switches the route with `replace`, so Back leaves Structure and does not walk
 * the tabs (ADR-0135, the stacked tabs). The scroll resets to the top on every tab, as the desktop
 * layout's pane does, because the scroll container outlives a change of tab. The counts are the
 * desktop's (`useStructureTabCounts`): a tab whose read has not answered is its label alone.
 * The rail is hidden and the page records the last ledger, as every phone page does.
 *
 * It hands the tab the scroll container and the pill slot (`StructureScrollContext`): a windowed
 * list scrolls with the page, and a floating "New …" pill sits in the slot beside the scroll
 * region, over its end spacer.
 */
export function PhoneStructureFrame({ active, children }: { active: StructureTab; children: ReactNode }) {
    useHideRail();
    // The rail is what remembers the last ledger on the desktop, and it is not drawn here: the
    // same hook writes the memory, so a reload of the tab comes back to this ledger.
    useEffectiveLedger();
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const { ledger, canEdit } = useLedgerRole(ledgerId);
    const counts = useStructureTabCounts(ledgerId);
    const navigate = useNavigate();

    const [scrollParent, setScrollParent] = useState<HTMLElement | null>(null);
    const [pillSlot, setPillSlot] = useState<HTMLElement | null>(null);
    // The scroll container belongs to this frame, so it outlives a change of tab; left alone, a tab
    // would open at the previous tab's offset, with the strip scrolled away.
    const lastTab = useRef(active);
    useEffect(() => {
        if (lastTab.current === active) return;
        lastTab.current = active;
        if (scrollParent !== null) scrollParent.scrollTop = 0;
    }, [active, scrollParent]);

    const tabs: StackedTab[] = TABS.map((t) => ({ id: t.id, label: t.label, count: counts[t.id] }));
    const switchTo = (id: string) => {
        // A replace, so Back leaves Structure instead of stepping back through the tabs.
        if (id === 'accounts') void navigate({ to: '/ledgers/$ledgerId/accounts', params: { ledgerId }, replace: true });
        else if (id === 'categories') void navigate({ to: '/ledgers/$ledgerId/categories', params: { ledgerId }, replace: true });
        else if (id === 'tags') void navigate({ to: '/ledgers/$ledgerId/tags', params: { ledgerId }, replace: true });
    };
    const current = TABS.find((t) => t.id === active);

    return (
        <MainArea>
            <PhoneTitleBar
                ledgerId={ledgerId}
                ledgerName={null}
                accountName="Structure"
                leading={<GoToMenu />}
                onSelect={null}
                onMore={null}
                // Said once, here, for the three tabs: the Overview words it the same way.
                trailing={ledger && !canEdit ? (
                    <span className="mr-2 flex-none rounded-full bg-chip-neutral px-2 py-0.5 text-xs font-medium text-chip-neutral-text">
                        View only
                    </span>
                ) : undefined}
            />
            <div className="relative min-h-0 flex-1">
                <div
                    ref={setScrollParent}
                    role="region"
                    aria-label="Structure"
                    tabIndex={-1}
                    className="absolute inset-0 overflow-y-auto focus-visible:outline-none"
                >
                    <PhoneFieldScope>
                        <div className="px-4 pt-3">
                            <StackedTabs label="Structure sections" tabs={tabs} value={active} onChange={switchTo} />
                        </div>
                        {/* The heading used to say which list this was. It says Structure on all three
                            now, so the outline names the tab here, for a reader who navigates by headings. */}
                        {current ? <h2 className="sr-only">{current.label}</h2> : null}
                        <StructureScrollContext.Provider value={{ scrollParent, pillSlot }}>
                            {children}
                        </StructureScrollContext.Provider>
                    </PhoneFieldScope>
                    {/* The end spacer, so the last card clears the floating pill. */}
                    <div aria-hidden className="h-fixed-96px" />
                </div>
                <div ref={setPillSlot} />
            </div>
        </MainArea>
    );
}
