import { useRef, useState, type KeyboardEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { Checkbox } from '@/components/ui/Checkbox';
import { fetchSecurity } from '@/lib/api';
import type { SecurityDetail } from '@/lib/types';

import { SecurityFormFields } from '../../components/SecurityForm';
import { EditorFooter } from '../../register/investment/phone/editor/EditorFooter';
import { EditorSheetFrame } from '../../register/investment/phone/editor/EditorSheetFrame';
import { useEditSecurity } from '../useEditSecurity';
import {
    SecurityClassificationRows, SecurityClassificationSheet, type ClassificationPicker,
} from './SecurityClassificationRows';
import { SleevesBox } from './SleevesBox';

/** Why Save is off after the asset class is moved onto multi-asset: its sleeves are not edited here. */
export const MULTI_ASSET_SWITCH_REASON = 'To save this as multi-asset, set its sleeves on the desktop layout.';

/**
 * Edit security on a phone (ADR-0135, the security edit sheet): the edit dialog's other drawing over
 * the same hook (`useEditSecurity`: the draft, the sleeves read, and the save, which is two sequenced
 * versioned requests), so a save sends the PATCH and the PUT the dialog sends, each at the version the
 * one before answered, and a stale version is answered by the same conflict question drawn as a sheet.
 *
 * One full-height sheet in the editor frame: the form's own fields (`SecurityFormFields`, at the
 * phone's field size and its native Asset class select), the classification as picker rows, for a
 * multi-asset security the sleeves box read-only (they are edited on the desktop layout, and the save
 * sends the stored ones unchanged), and the Active row. The footer is Cancel and Save: the dialog's
 * "Back to catalog" is not drawn, the page under the sheet carries the way back.
 *
 * Save waits until the sleeves of a multi-asset security have been read, and stays refused, with the
 * failure printed in the box, when that read fails: a save before it would replace them with nothing.
 * Moving the class onto multi-asset from another refuses Save with its reason, because the sleeves it
 * needs cannot be given here.
 *
 * The security the sheet opens on is the one the page holds, taken once when it opens: a refetch while
 * someone edits does not move it. Use current seats a fresh editor from the security as it is now.
 */
export function EditSecuritySheet({ ledgerId, securityId, onClose }: {
    ledgerId: string;
    securityId: string;
    onClose: () => void;
}) {
    const queryClient = useQueryClient();
    const key = ['security', ledgerId, securityId];
    const [opened, setOpened] = useState<SecurityDetail | undefined>(() => queryClient.getQueryData<SecurityDetail>(key));
    // Bumped when the editor is re-seated from the security as it is now (Use current).
    const [seat, setSeat] = useState(0);
    // The page has the security by the time it opens this; a read is only the way out of a cold cache.
    const read = useQuery({
        queryKey: key,
        queryFn: () => fetchSecurity(ledgerId, securityId),
        enabled: opened === undefined,
    });
    if (opened === undefined && read.data !== undefined) setOpened(read.data);
    if (opened === undefined) return null;

    return (
        <EditSecurityBody
            key={seat}
            ledgerId={ledgerId}
            securityId={securityId}
            initial={opened}
            onClose={onClose}
            onDiscarded={(current) => {
                // The security as it is now: the page and a fresh editor show it; a security that is
                // gone closes the editor and the page reloads.
                if (current === null) {
                    onClose();
                } else {
                    queryClient.setQueryData(key, current);
                    setOpened(current);
                    setSeat((n) => n + 1);
                }
                void queryClient.invalidateQueries({ queryKey: key });
                void queryClient.invalidateQueries({ queryKey: ['securities', ledgerId] });
                void queryClient.invalidateQueries({ queryKey: ['security-components', ledgerId, securityId] });
            }}
        />
    );
}

function EditSecurityBody({ ledgerId, securityId, initial, onClose, onDiscarded }: {
    ledgerId: string;
    securityId: string;
    initial: SecurityDetail;
    onClose: () => void;
    onDiscarded: (current: SecurityDetail | null) => void;
}) {
    const editor = useEditSecurity({ ledgerId, securityId, initial, onClose, onDiscarded, conflictPlacement: 'sheet' });
    const { form } = editor;
    const [picker, setPicker] = useState<ClassificationPicker | null>(null);
    const saveRef = useRef<HTMLButtonElement | null>(null);

    // Return in a text field presses Save as Enter does on the desktop's form: through the button, so a
    // refused Save (an invalid form, the sleeves unread, a save in flight) refuses the press too.
    const onReturn = (e: KeyboardEvent<HTMLElement>) => {
        if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement) || e.target.type === 'checkbox') return;
        e.preventDefault();
        saveRef.current?.click();
    };

    return (
        <>
            <EditorSheetFrame
                title="Edit security"
                pending={editor.isPending}
                onClose={onClose}
                bodySections={(
                    <div role="group" aria-label="Security" onKeyDown={onReturn} className="flex flex-col gap-4">
                        <SecurityFormFields
                            form={form}
                            errorCode={editor.errorCode}
                            touchRows
                            extras={(
                                <>
                                    <SecurityClassificationRows
                                        editor={editor}
                                        assetClass={form.assetClass}
                                        openPicker={setPicker}
                                    />
                                    {form.assetClass === 'multi_asset' ? (
                                        <SleevesBox rows={editor.sleeves} readError={editor.sleevesReadError} />
                                    ) : null}
                                    <Checkbox
                                        boxSize="lg"
                                        label="Active"
                                        checked={editor.isActive}
                                        pending={editor.isPending}
                                        onChange={(e) => editor.setIsActive(e.target.checked)}
                                        // The Auto-update row follows it: the two checkbox rows sit one 44px
                                        // row apart, so this one takes back the gap the fields above keep.
                                        wrapperClassName="-mb-4 min-h-control-44px gap-3 text-base text-text"
                                    />
                                </>
                            )}
                        />
                    </div>
                )}
                footer={(
                    <EditorFooter
                        reasons={editor.switchedToMultiAsset ? [MULTI_ASSET_SWITCH_REASON] : []}
                        summary={null}
                        saveError={editor.saveError}
                        onCancel={onClose}
                        onSave={editor.submit}
                        saveRef={saveRef}
                        saveLabel="Save"
                        savingLabel="Saving…"
                        saveBlocked={editor.saveDisabled || editor.switchedToMultiAsset}
                        pending={editor.isPending}
                        submittingNow={editor.isPending}
                    />
                )}
                besideSheets={picker !== null ? (
                    <SecurityClassificationSheet editor={editor} picker={picker} onClose={() => setPicker(null)} />
                ) : undefined}
            />
            {/* A sibling of the editor, never inside it: the editor stays open under the question. */}
            {editor.conflictDialog}
        </>
    );
}
