import { Outlet, useLocation, useParams } from '@tanstack/react-router';

import { useLayoutMode } from '@/lib/layoutMode';

import { PhoneStructureFrame, type StructureTab } from './phone/PhoneStructureFrame';
import { StructureLayout } from './StructureLayout';

/** The tab whose path the page is at, as the desktop layout reads it; Accounts when none matches. */
function tabAt(pathname: string, ledgerId: string): StructureTab {
    for (const tab of ['categories', 'tags'] as const) {
        const path = `/ledgers/${ledgerId}/${tab}`;
        if (pathname === path || pathname.startsWith(`${path}/`)) return tab;
    }
    return 'accounts';
}

/**
 * The Structure layout's dispatcher (ADR-0132, ADR-0134, ADR-0135): the phone's frame on a phone layout,
 * the desktop's layout everywhere else. Accounts, Categories and Tags are one page with a tab each
 * on both layouts, so one frame serves the three tabs and each tab is drawn into its outlet by its own
 * dispatcher (`AccountsRouter`, `CategoriesRouter`, `TagsRouter`). The frame is the page's title bar,
 * the tabs and the one scrolling region; the tab that is open is the one the path names, as the
 * desktop layout reads it.
 *
 * A tag's own page is not under this layout (it has its own title bar and trail), so it has its own
 * dispatcher, `TagPageRouter`. The layout holds still while a sheet is open (lib/layoutMode.ts), so a
 * window change never drops a draft.
 */
export function StructureRouter() {
    const { layout } = useLayoutMode();
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const { pathname } = useLocation();
    return layout === 'phone' ? (
        <PhoneStructureFrame active={tabAt(pathname, ledgerId)}>
            <Outlet />
        </PhoneStructureFrame>
    ) : (
        <StructureLayout />
    );
}
