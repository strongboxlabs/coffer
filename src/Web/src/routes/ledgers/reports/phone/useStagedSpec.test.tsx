import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';

import type { ReportSpec } from '@/types/report';

import { useStagedSpec } from './useStagedSpec';

/** The Settings sheet's draft: what is staged reads back at once and writes only what differs. */

const SPEC = {
    measure: 'Expenses', groupBy: 'Category', bucket: 'Month', dateMode: 'Sliding', windowCount: 12, windowUnit: 'Month', windowAlign: false,
} as unknown as ReportSpec;

describe('useStagedSpec', () => {
    it('reads the spec with the staged choices over it, and applies only the keys that differ', () => {
        const { result } = renderHook(() => useStagedSpec(SPEC));
        expect(result.current.applied).toEqual({});

        act(() => result.current.stage({ topN: 5, bucket: 'Month' }));
        expect(result.current.draft.topN).toBe(5);
        expect(result.current.applied).toEqual({ topN: 5 });
    });

    it('a choice put back is no change', () => {
        const { result } = renderHook(() => useStagedSpec(SPEC));
        act(() => result.current.stage({ topN: 5 }));
        act(() => result.current.stage({ topN: undefined }));
        expect(result.current.applied).toEqual({});
    });

    it('discard drops the draft', () => {
        const { result } = renderHook(() => useStagedSpec(SPEC));
        act(() => result.current.stage({ topN: 5 }));
        act(() => result.current.discard());
        expect(result.current.draft).toEqual(SPEC);
        expect(result.current.applied).toEqual({});
    });

    it('a range is staged against the draft: Day goes and Compare goes with a range that cannot take them', () => {
        const day = { ...SPEC, bucket: 'Day', windowCount: 1 } as unknown as ReportSpec;
        const { result } = renderHook(() => useStagedSpec(day));
        act(() => result.current.stageRange({ dateMode: 'Sliding', windowCount: 24, windowUnit: 'Month', windowAlign: false }));
        expect(result.current.draft.windowCount).toBe(24);
        expect(result.current.draft.bucket).not.toBe('Day');
    });
});
