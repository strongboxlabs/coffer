import { useBankSheetModel } from '../../register/bank/phone/editor/useBankSheetModel';
import { useInvestmentSheetModel } from '../../register/investment/phone/editor/useInvestmentSheetModel';
import type { useReminderEditor } from '../useReminderEditor';

/**
 * The phone editors' models, seated for a series. The series editor's save is a mutation of the
 * shared hook (`useReminderEditor`); its in-flight flag goes into each model here, away from the
 * sheet that draws the footer, so the footer's button is held by the model's own `pending` and
 * not by a flag the sheet reads (the pending-button rule reads a name bound to one as busy).
 */

type Editor = ReturnType<typeof useReminderEditor>;

interface Seat {
    editor: Editor;
    ledgerId: string;
    sourceId: string;
    currency: string;
}

/** A bank series: the bank sheet's model, in create mode over the template (`prefill`). */
export function useBankSeriesModel({ editor, ledgerId, sourceId, currency }: Seat) {
    return useBankSheetModel({
        ledgerId,
        mode: {
            kind: 'new',
            sourceAccountId: sourceId,
            prefill: editor.bankPrefill?.prefill,
            // On an edit the prefill IS the stored template: a save sends only what differs from it.
            prefillIsStored: editor.isEdit,
        },
        payees: editor.payees,
        accounts: editor.accounts,
        accountPaths: editor.accountPaths,
        currency,
        onSaveCreate: editor.onBankSubmit,
        isSaving: editor.saveBank.isPending,
        // A refused save is shown once, in the footer's refusal line.
        saveError: null,
        onSecondAmountSideChange: editor.setSecondSide,
        // A template carries no tax date; an occurrence takes its own at Post or skip.
        taxDate: false,
    });
}

/** An investment series: the investment sheet's model, in fire mode over the template (`initialDraft`). */
export function useInvestmentSeriesModel(
    { editor, ledgerId, sourceId, currency }: Seat,
    isTradeCommission: boolean,
    onCancel: () => void,
) {
    return useInvestmentSheetModel({
        ledgerId,
        brokerageAccountId: sourceId,
        accounts: editor.accounts,
        currency,
        isTradeCommission,
        onCancel,
        isSaving: editor.saveInvestment.isPending,
        // As for the bank series: no tax date on a template.
        taxDate: false,
        mode: {
            kind: 'fire',
            initialDraft: editor.investmentDraft?.draft,
            // On an edit the draft IS the stored template.
            initialIsStored: editor.isEdit,
            onSubmit: editor.onInvestmentSubmit,
        },
    });
}
