import type { TagDto } from '@/lib/types';

import { transactionCountLabel } from '../structure/rowStyles';

/**
 * The body of a tag's delete confirm, in its three forms: a tag on transactions the registers show,
 * one only on hidden or merged-away transactions, on reminders or behind a line's own tags, and one
 * that is used nowhere; and the failure of the last attempt. Shared by the desktop's confirm dialog
 * and the phone's confirm sheet.
 */
export function TagDeleteBody({ tag, error }: { tag: TagDto; error: string | null }) {
    return (
        <>
            {tag.transactionCount > 0 ? (
                <>
                    This tag is on{' '}
                    <span className="font-medium text-text">
                        {transactionCountLabel(tag.transactionCount)}
                    </span>
                    ; deleting it removes it from{' '}
                    {tag.transactionCount === 1 ? 'it' : 'them'} (the transactions
                    themselves are kept). A side left with no tags of its own then
                    shows the other side’s as inherited.
                </>
            ) : tag.usageCount > 0 ? (
                <>
                    No register shows this tag on a transaction. It is on hidden or
                    merged-away transactions, on reminders, or behind a line’s own
                    tags; deleting it removes it from all of those.
                </>
            ) : (
                <>This permanently deletes the tag. It isn’t used on any transaction.</>
            )}
            {error !== null ? (
                <p role="alert" className="mt-2 text-state-danger">{error}</p>
            ) : null}
        </>
    );
}
