// Version checks on transaction writes (FU-100).
//
// Every register row carries its header's `version`. A write that edits, approves,
// deletes or merges a header sends the version the user was looking at; the server
// refuses it with 409 when the header has moved on. The wire names live HERE and
// nowhere else, so a rename on the API side is a change to this file alone.

import type { ApiError } from './_request';
import type { RegisterEntry, TransactionVersionConflict } from '../types/register';
import type { SelectionRequest, VersionedSelectionRequest } from '../types/selection';

/** The 409 code of a single-header write that named a stale version. */
export const TRANSACTION_VERSION_CONFLICT = 'transaction-version-conflict';

/** The 409 code of an explicit bulk selection that named stale headers. */
export const BULK_VERSION_CONFLICT = 'bulk-version-conflict';

/** The member a PATCH or merge body carries the header's version in. */
export const VERSION_MEMBER = 'version';

/** The member a merge body carries the WINNER's version in (the loser's is `version`). */
export const MERGE_FROM_VERSION_MEMBER = 'fromVersion';

/** The `If-Match` header a DELETE or an approve carries the header's version in. */
export function ifMatchHeaders(version: number): Record<string, string> {
    return { 'If-Match': `"${version}"` };
}

/** The two versions a merge names: the row folded away (the route's header) and the survivor. */
export interface MergeVersions {
    /** The header being folded in (the edited row, the loser). */
    version: number;
    /** The surviving header the edited row folds into. */
    fromVersion: number;
}

/** A merge request's body: the survivor's id with both versions. */
export function mergeBody(fromHeaderId: string, versions: MergeVersions): Record<string, unknown> {
    return {
        fromHeaderId,
        [MERGE_FROM_VERSION_MEMBER]: versions.fromVersion,
        [VERSION_MEMBER]: versions.version,
    };
}

/**
 * A header's version as the rows of a window show it. A write acts on a row the window
 * shows, so one it does not show is a defect: this throws rather than send without a
 * version and skip the check.
 */
export function versionOfHeader(
    entries: readonly RegisterEntry[],
    headerId: string,
): number {
    const version = windowVersionOfHeader(entries, headerId);
    if (version === undefined) {
        throw new Error(`Transaction ${headerId} is not in the loaded window, so its version is unknown.`);
    }
    return version;
}

/** The same lookup for a header that may legitimately be outside the window (a merge survivor). */
export function windowVersionOfHeader(
    entries: readonly RegisterEntry[],
    headerId: string,
): number | undefined {
    for (const entry of entries) {
        const rows = entry.kind === 'txn' ? [entry.txn] : entry.legs;
        for (const row of rows) {
            if (row.headerId === headerId) return row.version;
        }
    }
    return undefined;
}

/**
 * The version of each of `headerIds`, as the window shows it: exactly those ids, no more.
 * The server refuses a selection missing one (422 `bulk-version-required`), so one the
 * window no longer shows fails here, closed, with words the action's own error surface
 * prints, rather than going out without it.
 */
export function versionsOfHeaders(
    entries: readonly RegisterEntry[],
    headerIds: readonly string[],
): Record<string, number> {
    const wanted = new Set(headerIds);
    const out: Record<string, number> = {};
    for (const entry of entries) {
        const rows = entry.kind === 'txn' ? [entry.txn] : entry.legs;
        for (const row of rows) {
            if (wanted.has(row.headerId)) out[row.headerId] = row.version;
        }
    }
    if (Object.keys(out).length !== wanted.size) {
        throw new Error(
            'Some of the selected transactions are no longer loaded here, so their current state is unknown. '
            + 'Reload the register and select them again.');
    }
    return out;
}

/**
 * An explicit selection with the versions of its headers, as the window shows them now.
 * A select-all carries none: it names no header, and the server resolves it itself.
 */
export function withHeaderVersions(
    selection: SelectionRequest,
    entries: readonly RegisterEntry[],
): VersionedSelectionRequest {
    if (selection.kind !== 'explicit') return selection;
    return { ...selection, headerVersions: versionsOfHeaders(entries, selection.headerIds) };
}

/** The single-header conflict an error carries, or undefined when it is another error. */
export function versionConflictOf(error: unknown): TransactionVersionConflict | undefined {
    const api = error as Partial<ApiError> | null;
    return api?.code === TRANSACTION_VERSION_CONFLICT ? api.versionConflict : undefined;
}

/** Whether an error is a bulk selection naming headers that changed. */
export function isBulkVersionConflict(error: unknown): boolean {
    const api = error as Partial<ApiError> | null;
    return api?.code === BULK_VERSION_CONFLICT;
}

/** The words a refused bulk write shows: the existing bulk failure surfaces print them as they are. */
export function bulkConflictWords(error: ApiError): string {
    const count = error.bulkVersionConflict?.staleCount ?? 0;
    return `${count} of the selected rows changed since you loaded them. Nothing was changed.`;
}
