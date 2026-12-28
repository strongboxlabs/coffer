import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';

import {
    FieldSizeContext, FieldTextContext, PHONE_FIELD, PHONE_FIELD_TEXT,
} from '@/components/ui/fieldSize';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/cn';

import { pickedAccountText } from '../../../investment/phone/editor/pickedAccountText';
import { PickerRow } from '../../../investment/phone/editor/PickerRow';
import { PhoneSheet } from '../../../investment/phone/PhoneSheet';
import { BankAmountField } from './BankAmountField';
import { BankMemoField, BankTagsRow } from './BankNotesFields';
import { BankSecondAmount } from './BankSecondAmount';
import { COUNTERPARTY_PLACEHOLDER } from './splitLineText';
import type { BankSheetModel } from './useBankSheetModel';

/**
 * Return in a split line's memo types a line break, as the desktop's leg memo does
 * (`bank-edit/fields/PostingRowEditor.tsx`): ADR-0134 E1. The transaction's own Memo is the one
 * that presses Save (ADR-0134 C4). This is the one place the answer lives: a function here that presses
 * Done, or the transaction's Save, would change it; undefined leaves the textarea's own Return.
 */
const LINE_MEMO_RETURN: (() => void) | undefined = undefined;

/**
 * "Split line N": one split line's fields, in a partial-height sheet over the editor (ADR-0134
 * D1 (a)), with the grab bar every partial-height sheet has. In the order the desktop's row has
 * them: Category (an Account on a category's register), Amount with its sign key, the second
 * amount when the counterparty is an account in another currency, Memo, Tags; then Move up, Move
 * down and Remove split, and Done, which closes the sheet.
 *
 * The sheet holds no draft: every field writes the editor's posting at once, so closing it (Done,
 * Close, the backdrop, Back) keeps what was typed, as the cards behind it show. N is the line's
 * place in the list, read live, so Move up and Move down renumber the title with the line.
 *
 * Its pickers (the category sheet, the tags sheet) open as sheets beside it, over it, and Back
 * closes only the top one (components/ui/sheetHistory.ts).
 */
export function SplitLineSheet({
    model, ledgerId, onDone,
}: {
    model: BankSheetModel;
    ledgerId: string;
    onDone: () => void;
}) {
    const { editor, lineKey } = model;
    const index = editor.postings.findIndex((p) => p.key === lineKey);
    const posting = editor.postings[index];
    if (posting === undefined) return null;
    const n = index + 1;
    const last = index === editor.postings.length - 1;
    const pending = model.pending;
    const side = editor.sideOf(posting);
    const issues = editor.issues.filter((i) => i.key === posting.key);
    const counterpartyIssue = issues.find((i) => i.kind === 'counterparty');
    const amountIssue = issues.find((i) => i.kind === 'amount');
    const secondIssue = issues.find((i) => i.kind === 'second');
    const path = pickedAccountText(model.accounts, model.accountPaths, posting.counterpartyId);
    return (
        // `picker`, not `tall`: as tall as its fields, with the editor showing dimmed above it; the
        // body scrolls inside when the fields outgrow the room.
        <PhoneSheet title={`Split line ${n}`} picker aboveKeypad onClose={onDone} footer={(
            <Button type="button" size="touch" className="w-full" onClick={onDone}>Done</Button>
        )}>
            <FieldSizeContext.Provider value={PHONE_FIELD}>
                <FieldTextContext.Provider value={PHONE_FIELD_TEXT}>
                    <div className="flex flex-col gap-4 px-4 py-4">
                        <PickerRow
                            label={editor.counterparty.noun}
                            value={path}
                            placeholder={COUNTERPARTY_PLACEHOLDER}
                            error={counterpartyIssue?.hint ?? null}
                            pending={pending}
                            onOpen={() => model.setPicking({ kind: 'counterparty', key: posting.key })}
                        />
                        <BankAmountField
                            posting={posting}
                            currency={editor.currencyOf(posting)}
                            onPatch={(patch) => editor.patchPosting(posting.key, patch)}
                            error={amountIssue?.hint ?? null}
                            pending={pending}
                        />
                        {side !== null ? (
                            <BankSecondAmount
                                ledgerId={ledgerId}
                                posting={posting}
                                side={side}
                                currency={editor.currencyOf(posting)}
                                date={editor.postedAt}
                                pending={pending}
                                onPatch={(fields) => editor.patchPosting(posting.key, fields)}
                                error={secondIssue?.hint ?? null}
                            />
                        ) : null}
                        <BankMemoField
                            label="Memo"
                            value={posting.legMemo}
                            onChange={(legMemo) => editor.patchPosting(posting.key, { legMemo })}
                            onReturn={LINE_MEMO_RETURN}
                            placeholder="(optional)"
                            pending={pending}
                        />
                        <BankTagsRow
                            label="Tags"
                            tags={posting.tags}
                            withinLimit={posting.tags.length <= editor.lineTagCeiling(posting)}
                            pending={pending}
                            onOpen={() => model.setPicking({ kind: 'tags', key: posting.key })}
                        />
                        <div className="grid grid-cols-2 gap-3">
                            <Button
                                type="button"
                                variant="secondary"
                                size="touch"
                                disabled={index === 0}
                                pending={pending}
                                onClick={() => editor.movePosting(posting.key, -1)}
                            >
                                <ArrowUp className="size-icon-lg" aria-hidden />
                                Move up
                            </Button>
                            <Button
                                type="button"
                                variant="secondary"
                                size="touch"
                                disabled={last}
                                pending={pending}
                                onClick={() => editor.movePosting(posting.key, 1)}
                            >
                                <ArrowDown className="size-icon-lg" aria-hidden />
                                Move down
                            </Button>
                        </div>
                        <Button
                            type="button"
                            variant="secondary"
                            size="touch"
                            className={cn('w-full text-state-danger')}
                            pending={pending}
                            onClick={() => model.removeLine(posting.key)}
                        >
                            <Trash2 className="size-icon-lg" aria-hidden />
                            Remove split
                        </Button>
                    </div>
                </FieldTextContext.Provider>
            </FieldSizeContext.Provider>
        </PhoneSheet>
    );
}
