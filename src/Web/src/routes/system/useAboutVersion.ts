import { useQuery } from '@tanstack/react-query';

import { fetchVersion } from '@/lib/api';

// About (ADR-0044) — installation-wide version info, one row per layer:
//   UI  — build-time constants injected by Vite (vite-env.d.ts).
//   API — assembly attributes from GET /api/meta/version.
//   DB  — the latest applied migration, same endpoint.
// Matching UI/API build numbers confirm both were built from the same commit;
// a mismatch is a "restart the API after the merge" signal. (Was a modal off
// the sidebar's (i); now the About tab of System settings.)

const uiVersion = {
    version: __APP_VERSION__,
    build: __APP_BUILD__,
    commit: __APP_COMMIT__,
    commitDate: __APP_COMMIT_DATE__,
};

export interface AboutRow {
    label: 'UI' | 'API' | 'DB';
    value: string;
    /** The value is a state ("Loading…", "Unavailable"), not a version. */
    muted: boolean;
}

/**
 * The three version rows About draws, in both layouts: what each layer reports, or "Loading…" while
 * the read is pending and "Unavailable" when it failed (no Retry: a version is fixed for the life of
 * the running processes).
 */
export function useAboutVersion(): readonly AboutRow[] {
    const versionQuery = useQuery({
        queryKey: ['version'],
        queryFn: fetchVersion,
        staleTime: Infinity,   // fixed for the life of the running processes
    });

    const api = versionQuery.data?.api;
    const db = versionQuery.data?.db;

    return [
        {
            label: 'UI',
            value: buildLine(uiVersion.version, uiVersion.build, uiVersion.commit, uiVersion.commitDate),
            muted: false,
        },
        {
            label: 'API',
            value: versionQuery.isPending
                ? 'Loading…'
                : versionQuery.isError || !api
                  ? 'Unavailable'
                  : buildLine(api.version, api.build, api.commit, api.commitDate),
            muted: versionQuery.isPending || versionQuery.isError || !api,
        },
        {
            label: 'DB',
            value: versionQuery.isPending
                ? 'Loading…'
                : versionQuery.isError || !db
                  ? 'Unavailable'
                  : `schema ${db.schemaVersion} · ${db.script}`,
            muted: versionQuery.isPending || versionQuery.isError || !db,
        },
    ];
}

// "version · build N · sha · date", dropping the date when there was no git
// checkout at build time (commitDate empty).
function buildLine(version: string, build: number, commit: string, commitDate: string): string {
    const parts = [version, `build ${build}`, commit];
    if (commitDate) parts.push(commitDate);
    return parts.join(' · ');
}
