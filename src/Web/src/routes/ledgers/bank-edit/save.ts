import { mergeTransaction, patchTransaction } from '@/lib/api';
import type { PatchTransactionRequest, RegisterEntry } from '@/lib/types';

/**
 * The bank editor's edit save: a merge when the body arms one, else the PATCH.
 *
 * A merge is a command with its own route. Once a candidate is picked the
 * editor's fields are moot and it builds a merge-only body
 * (`{ mergeFromHeaderId }`), so the field's presence is the whole signal: there
 * is no mixed edit-and-merge save to tell apart, and the PATCH contract does
 * not accept the field. The edited row is the loser; the candidate survives as
 * it was entered, and the response is the survivor's entries.
 *
 * With `accountId`, both answer the saved header's entries on that account,
 * which the register swaps in place.
 *
 * `version` is the edited header's version the editor opened on (FU-100); the PATCH
 * carries it in its body, the merge names it beside the survivor's
 * (`body.mergeFromVersion`). The server refuses a stale one with 409.
 */
export function saveBankEdit(
    ledgerId: string,
    headerId: string,
    body: PatchTransactionRequest,
    accountId: string | undefined,
    version: number,
): Promise<RegisterEntry[]> {
    if (body.mergeFromHeaderId) {
        if (body.mergeFromVersion === undefined) {
            throw new Error('A merge names the survivor\'s version, and this one has none.');
        }
        return mergeTransaction(ledgerId, headerId, body.mergeFromHeaderId, accountId, {
            version,
            fromVersion: body.mergeFromVersion,
        });
    }
    // `mergeFromVersion` rides with a merge only; the PATCH contract has no such member.
    const { mergeFromVersion: _ignored, ...patch } = body;
    return patchTransaction(ledgerId, headerId, { ...patch, version }, accountId);
}
