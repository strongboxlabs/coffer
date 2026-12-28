import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/lib/mutation';

import { fetchBackupRetention, setBackupRetention } from '@/lib/api';
import { errorMessage } from '@/lib/errorMessage';
import type { BackupRetention } from '@/lib/types';

export const RETENTION_KEY = ['admin-backup-retention'] as const;

/** The most days, weeks or months a tier keeps (the server refuses more). */
export const RETENTION_MAX = 3650;

/** The fewest a tier keeps: at least one day of backups is always kept, the other tiers may be off. */
export const RETENTION_MIN = { daily: 1, weekly: 0, monthly: 0 } as const;

export type RetentionTier = keyof typeof RETENTION_MIN;

/**
 * What a typed value becomes: whole, never under the tier's minimum, and a value that is not a number
 * is the minimum. The upper bound is the field's own (`max`) and the server's, which refuses a larger
 * one in its own sentence; typing past it is not silently cut.
 */
export function retentionFromInput(text: string, min: number): number {
    return Math.max(min, Math.floor(Number(text) || 0));
}

/**
 * The retention policy as the server holds it (ADR-0074): the one policy for the local backups and the
 * Drive mirror. `refresh` reads it again after a save.
 */
export function useRetentionPolicy() {
    const queryClient = useQueryClient();
    const query = useQuery({ queryKey: RETENTION_KEY, queryFn: fetchBackupRetention });
    return { query, refresh: () => queryClient.invalidateQueries({ queryKey: RETENTION_KEY }) };
}

/**
 * The retention editor's draft and its save, for both layouts' drawing of the three fields. The draft
 * starts at what the server holds; a field's change keeps whole numbers at or over the tier's minimum;
 * Save sends the three values and is unavailable until one differs from what was read.
 */
export function useRetentionEditor(initial: BackupRetention, onSaved: () => void) {
    const [daily, setDaily] = useState(initial.retentionDaily);
    const [weekly, setWeekly] = useState(initial.retentionWeekly);
    const [monthly, setMonthly] = useState(initial.retentionMonthly);
    const [error, setError] = useState<string | null>(null);

    const mutation = useMutation({
        mutationFn: () => setBackupRetention({
            retentionDaily: daily, retentionWeekly: weekly, retentionMonthly: monthly,
        }),
        onSuccess: () => { setError(null); onSaved(); },
        onError: (err) => setError(errorMessage(err, 'Could not save retention.')),
    });

    const changed = daily !== initial.retentionDaily
        || weekly !== initial.retentionWeekly
        || monthly !== initial.retentionMonthly;

    return {
        daily,
        weekly,
        monthly,
        setDaily: (text: string) => setDaily(retentionFromInput(text, RETENTION_MIN.daily)),
        setWeekly: (text: string) => setWeekly(retentionFromInput(text, RETENTION_MIN.weekly)),
        setMonthly: (text: string) => setMonthly(retentionFromInput(text, RETENTION_MIN.monthly)),
        changed,
        save: () => mutation.mutate(),
        saving: mutation.isPending,
        error,
    };
}
