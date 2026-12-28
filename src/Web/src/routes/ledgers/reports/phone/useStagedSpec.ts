import { useCallback, useMemo, useState } from 'react';

import type { ReportSpec } from '@/types/report';

import { rangePatch } from '../reportSpec';
import { changedPatch } from './reportSettingsModel';

/**
 * A draft of the report's spec for a sheet that applies once (ADR-0135): the Settings
 * sheet holds what was changed in it apart from the spec in the URL, and Done writes the
 * difference in one step. Closing the sheet any other way (Close, Back, Escape) drops the
 * draft, so a half-made change never reaches the report under it.
 *
 * `draft` is the spec with the staged changes over it, which is what the sheet's rows read:
 * a range that cannot take Day turns Day off in the Period row before anything is applied.
 * `applied` is only the keys whose value differs from the spec in force, so a Done that
 * changed nothing writes nothing.
 */
export function useStagedSpec(spec: ReportSpec) {
    const [staged, setStaged] = useState<Partial<ReportSpec>>({});
    const draft = useMemo<ReportSpec>(() => ({ ...spec, ...staged }), [spec, staged]);

    const stage = useCallback((patch: Partial<ReportSpec>) => {
        setStaged((s) => ({ ...s, ...patch }));
    }, []);

    /** A range choice: staged with what it makes impossible put right in the same step (Day on a long range, Compare on a range with no start). */
    const stageRange = useCallback((range: Partial<ReportSpec>) => {
        setStaged((s) => ({ ...s, ...rangePatch({ ...spec, ...s }, range) }));
    }, [spec]);

    const discard = useCallback(() => setStaged({}), []);

    const applied = useMemo(() => changedPatch(spec, staged), [spec, staged]);

    return { draft, stage, stageRange, discard, applied };
}
