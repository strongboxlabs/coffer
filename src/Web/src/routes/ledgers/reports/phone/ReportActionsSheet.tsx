import { cn } from '@/lib/cn';

import { leaveSheetsThen } from '../../phone/GoToLeave';
import { SHEET_ROW } from '../../register/investment/phone/editor/SheetSearch';
import { PhoneSheet } from '../../register/investment/phone/PhoneSheet';

/** One action of the report's ⋯ sheet. */
export interface ReportAction {
    id: string;
    label: string;
    /** Said at the right of the label: "as shown", or "all" and the line count. */
    hint?: string;
    run: () => void;
}

/**
 * The report's ⋯ sheet: the actions of the desktop's header, in its order, as 52px rows titled
 * with the report's name. A hint (the CSV items' "as shown", or "all" and a count) is drawn at the right
 * of its row. The frame decides what is listed (Revert when the report is Edited, Save for the
 * owner of the loaded report, Save as… always, Edit details… for the owner, the CSV exports the
 * report has); Print is never listed on a phone.
 *
 * A choice gives the sheet's history entry back first and then runs the action (leaveSheetsThen):
 * Revert and a save write the report's address, and a write made while the sheet's entry was
 * still on the history would be undone by the Back that closes it.
 */
export function ReportActionsSheet({ title, actions, onClose }: {
    title: string;
    actions: readonly ReportAction[];
    onClose: () => void;
}) {
    return (
        <PhoneSheet title={title} onClose={onClose}>
            <ul>
                {actions.map((action) => (
                    <li key={action.id}>
                        <button
                            type="button"
                            onClick={() => leaveSheetsThen(() => { onClose(); action.run(); })}
                            className={cn(SHEET_ROW, 'border-b border-border/50 text-text active:bg-surface-hover')}
                        >
                            <span className="min-w-0 truncate">{action.label}</span>
                            {action.hint !== undefined ? (
                                <span className="flex-none text-sm text-text-muted">{action.hint}</span>
                            ) : null}
                        </button>
                    </li>
                ))}
            </ul>
        </PhoneSheet>
    );
}
