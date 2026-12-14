// Version checks on accounts, categories, tags, securities, reminders and budget cells
// (FU-100, ADR-0126). The same rule as the transactions' (transactionVersion.ts): an
// editor reads the entity's `version`, a write sends it back, and the server refuses it
// with 409 when the row has moved on.
//
// Every wire name this feature owns lives HERE and nowhere else, so a rename on the API
// side is a change to this file alone (and to the one read-DTO member each type names).

import type { ApiError } from './_request';
import type { EntityVersionConflict, VersionedEntity } from '../types/entityVersion';
import { BULK_VERSION_CONFLICT, ifMatchHeaders } from './transactionVersion';

export { ifMatchHeaders };

/** The entities the API versions beyond transactions, as their 409 `entity` member names them. */
export const VERSIONED_ENTITIES: readonly VersionedEntity[] = [
    'accounts', 'categories', 'securities', 'reminders', 'tags', 'budget-targets',
];

/** The 409 code of a write that named a stale version of `entity`. */
export function entityConflictCode(entity: VersionedEntity): string {
    return `${entity}-version-conflict`;
}

const CONFLICT_CODES: ReadonlySet<string> = new Set(VERSIONED_ENTITIES.map(entityConflictCode));

/** Whether a ProblemDetails `code` is one of the entity version conflicts. */
export function isEntityConflictCode(code: string | undefined): boolean {
    return code !== undefined && CONFLICT_CODES.has(code);
}

/** The member a PATCH, PUT or POST body carries the row's version in. */
export const ENTITY_VERSION_MEMBER = 'version';

/** The member a budget fill carries its per-cell versions in. */
export const BUDGET_FILL_VERSIONS_MEMBER = 'versions';

/** The key of one budget cell in a fill's `versions`: `<categoryId>:<yyyy-MM>`. */
export function budgetCellKey(categoryId: string, month: string): string {
    return `${categoryId}:${month}`;
}

/** The entity conflict an error carries, or undefined when it is another error. */
export function entityConflictOf(error: unknown): EntityVersionConflict | undefined {
    const api = error as Partial<ApiError> | null;
    return isEntityConflictCode(api?.code) ? api?.entityConflict : undefined;
}

/** Whether an error is a bulk write (a budget fill) naming cells that changed. */
export function isBulkCellConflict(error: unknown): boolean {
    const api = error as Partial<ApiError> | null;
    return api?.code === BULK_VERSION_CONFLICT && (api.bulkVersionConflict?.staleKeys.length ?? 0) > 0;
}

/** The words a refused budget fill shows. The fill writes nothing when any cell moved. */
export function bulkCellConflictWords(error: ApiError): string {
    const count = error.bulkVersionConflict?.staleCount ?? 0;
    return `${count} of the cells changed since you loaded them. Nothing was changed.`;
}
