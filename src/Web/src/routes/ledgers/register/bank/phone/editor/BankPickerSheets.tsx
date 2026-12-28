import { AccountCategorySheet } from '../../../investment/phone/editor/AccountCategorySheet';
import { TagsSheet } from '../../../investment/phone/editor/TagsSheet';
import { NoRateSheet } from '../../../investment/phone/NoRate';
import { COUNTERPARTY_PLACEHOLDER } from './splitLineText';
import { SplitLineSheet } from './SplitLineSheet';
import type { BankSheetModel } from './useBankSheetModel';

/**
 * The sheets the bank form's rows open, drawn beside the editor and not inside it
 * (EditorSheetFrame's `besideSheets`), each over the same hook state the desktop's pickers set: a
 * pick sets the draft and closes the sheet.
 *
 * Order is stacking order. The split line's sheet comes first, and the pickers a line's rows open
 * after it, so a picker opened from the line sheet is drawn over it and Back closes the picker
 * alone, leaving the line sheet as it was (components/ui/sheetHistory.ts). A picker opened from the
 * editor's own rows has no line sheet under it.
 */
export function BankPickerSheets({ model, ledgerId }: { model: BankSheetModel; ledgerId: string }) {
    const { editor, picking } = model;
    const close = () => model.setPicking(null);
    const picked = picking === null || picking.kind === 'noRate'
        ? null
        : picking.key === null ? null : editor.postings.find((p) => p.key === picking.key) ?? null;
    return (
        <>
            {model.lineKey !== null ? (
                <SplitLineSheet model={model} ledgerId={ledgerId} onDone={model.closeLine} />
            ) : null}
            {picking?.kind === 'counterparty' && picked !== null ? (
                <AccountCategorySheet
                    title={editor.counterparty.noun}
                    searchPlaceholder={COUNTERPARTY_PLACEHOLDER}
                    accounts={model.accounts}
                    isEligible={editor.isEligibleCounterparty}
                    frequent={editor.frequent}
                    valueId={picked.counterpartyId}
                    onPick={(id) => { editor.patchPosting(picked.key, { counterpartyId: id }); close(); }}
                    onClose={close}
                />
            ) : null}
            {picking?.kind === 'tags' && picking.key === null ? (
                <TagsSheet
                    tags={editor.tags}
                    allTags={editor.allTags}
                    placeholderTags={editor.inherited?.tags}
                    maxCount={editor.tagCeiling}
                    onChange={editor.setTags}
                    onClose={close}
                />
            ) : null}
            {picking?.kind === 'tags' && picked !== null ? (
                <TagsSheet
                    tags={picked.tags}
                    allTags={editor.allTags}
                    placeholderTags={undefined}
                    maxCount={editor.lineTagCeiling(picked)}
                    onChange={(tags) => editor.patchPosting(picked.key, { tags })}
                    onClose={close}
                />
            ) : null}
            {picking?.kind === 'noRate' ? <NoRateSheet missing={picking.missing} onClose={close} /> : null}
        </>
    );
}
