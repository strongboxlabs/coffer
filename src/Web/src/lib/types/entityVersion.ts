// What a 409 `<entity>-version-conflict` carries (FU-100, ADR-0126 D5).

/** The entities, as the 409's `entity` member names them. A category's refusal is
 *  `categories-version-conflict` although it is an `accounts` row. */
export type VersionedEntity =
    | 'accounts'
    | 'categories'
    | 'securities'
    | 'reminders'
    | 'tags'
    | 'budget-targets';

/**
 * The extensions of a 409 version conflict on one of the entities: the one the write
 * named, the version it is at now, and `current`, the entity as its editor loads it
 * (null when the row is gone). A budget cell's refusal also names its `month`, and its
 * `currentVersion` is 0 when the cell has no row.
 */
export interface EntityVersionConflict {
    entity: VersionedEntity;
    entityId: string;
    currentVersion: number;
    /** The entity's current read DTO, or null when it no longer exists. */
    current: unknown;
    /** A budget cell's month, `yyyy-MM-dd`. */
    month?: string;
}
