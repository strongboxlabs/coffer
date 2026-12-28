import { useState } from 'react';

import { useFifoPreview, type FifoPreview } from '../../../../investment-edit/fields/useFifoPreview';
import {
    useInvestmentTxnEditor,
    type InvestmentTxnEditor,
    type InvestmentTxnEditorProps,
} from '../../../../investment-edit/hooks/useInvestmentTxnEditor';
import type { InvestmentSummary } from '../../../../investment-edit/investmentSummary';

/** The sheets a row of the investment form opens. */
export type InvestmentPicker = 'action' | 'security' | 'category' | 'transfer' | 'fee' | 'tags';

/**
 * Everything the investment editor's screen draws from: the desktop's hook, the lots a share
 * transfer takes, the footer's summary and which picker sheet is open. The sheet, and a host
 * that embeds the investment fields in its own frame (the series editor in fire mode), call
 * this once and hand the result to `InvestmentSheetFields`, `InvestmentPickerSheets` and, where
 * it has one, an `EditorFooter`.
 */
export interface InvestmentSheetModel {
    editor: InvestmentTxnEditor;
    /** The lots a Sell, SellXfr or Transfer shares takes: the card under the fields. */
    lots: FifoPreview;
    /** The footer's summary; the basis a share transfer carries is the lots'. */
    summary: InvestmentSummary | null;
    picking: InvestmentPicker | null;
    setPicking: (next: InvestmentPicker | null) => void;
}

export function useInvestmentSheetModel(props: InvestmentTxnEditorProps): InvestmentSheetModel {
    const editor = useInvestmentTxnEditor(props);
    const { draft, currency } = editor;
    const [picking, setPicking] = useState<InvestmentPicker | null>(null);
    const lots = useFifoPreview({
        action: editor.action,
        brokerageAccountId: editor.brokerageId,
        ledgerId: props.ledgerId,
        securityId: draft.securityId,
        sharesInput: draft.shares,
        postedAt: draft.postedAt,
        excludeHeaderId: editor.editHeaderId,
        currency,
    });
    const summary = editor.summaryFor(
        editor.action === 'transfer_shares' && lots.state === 'ready' ? lots.totalBasisValue : null,
    );
    return { editor, lots, summary, picking, setPicking };
}
