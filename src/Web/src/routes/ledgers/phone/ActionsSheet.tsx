import type { ReactNode } from 'react';

import type { ContextMenuItem } from '@/components/ui/ContextMenu';

import { PhoneSheet } from '../register/investment/phone/PhoneSheet';
import { SheetItemList } from '../register/investment/phone/RowSheet';

/**
 * The phone's stand-in for a row's or a widget's menu (the kebab's `ContextMenu`): a bottom
 * sheet with a plain title, then the menu's own items in its own order and words
 * (`ContextMenuItem[]`), each at least 52px tall. It is the register's row sheet without the
 * row's facts (`RowSheetFrame`: the same `PhoneSheet` over the same `SheetItemList`), so a kebab
 * on the Overview and Reminders opens the same sheet a tapped register card does, with the same
 * grab bar, the same 44px Close and the same look for an item that cannot be taken
 * (aria-disabled, its reason beneath it).
 *
 * Choosing an item closes the sheet and then runs the item, the order the desktop menu keeps:
 * the menu is gone before the dialog or navigation the item opens. A disabled item is
 * heard but does nothing.
 *
 * `footerNote` is what the menu cannot offer here, printed under its items: the desk-only
 * sentence of an action the phone does not draw (Backups: "Download backups on the desktop
 * layout."). Pass a `DesktopOnlyNote` to carry the link to the layout setting; a bare string is
 * drawn as a 13px muted sentence. Nothing is drawn under the items without it.
 */
export function ActionsSheet({
    title,
    items,
    footerNote,
    onClose,
}: {
    /** What the menu is for: the series' payee, the widget's name. */
    title: string;
    items: readonly ContextMenuItem[];
    /** A note under the items, for an action this sheet leaves to the desktop layout. */
    footerNote?: ReactNode;
    onClose: () => void;
}) {
    return (
        <PhoneSheet title={title} onClose={onClose}>
            <SheetItemList
                items={items}
                onChoose={(item) => {
                    onClose();
                    item.onSelect();
                }}
            />
            {footerNote !== undefined && footerNote !== null && footerNote !== false ? (
                <div className="px-4 py-3 text-[0.8125rem] text-text-muted">{footerNote}</div>
            ) : null}
        </PhoneSheet>
    );
}
