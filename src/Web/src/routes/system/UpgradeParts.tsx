import type { ReactNode } from 'react';

import { cn } from '@/lib/cn';

import type { StepState } from './upgradeAttemptModel';

// The two small marks of the Upgrade page that both layouts draw the same way: the status word and
// the step's tick. Each layout draws the page around them (ADR-0135 D1).

export type PillTone = 'neutral' | 'success' | 'warn' | 'danger' | 'accent';

const PILL_TONES: Record<PillTone, string> = {
    neutral: 'bg-chip-neutral text-chip-neutral-text',
    success: 'bg-state-success-soft text-state-success',
    warn: 'bg-state-warning-soft text-state-warning',
    danger: 'bg-state-danger-soft text-state-danger',
    accent: 'bg-accent-soft text-accent-soft-text',
};

/** The small status word (Update available, Up to date, Upgrading). */
export function Pill({ tone, children }: { tone: PillTone; children: ReactNode }) {
    return (
        <span className={cn('inline-flex items-center self-start rounded-full px-2 py-0.5 text-xs font-semibold', PILL_TONES[tone])}>
            {children}
        </span>
    );
}

/** The mark before a step: done, under way, or waiting. */
export function StepMark({ state }: { state: StepState }) {
    if (state === 'done') {
        return (
            <span className="mt-0.5 inline-flex size-icon-md flex-none items-center justify-center rounded-full bg-state-success text-[0.625rem] leading-none text-surface">
                <span className="sr-only">Done: </span>✓
            </span>
        );
    }
    return state === 'now' ? (
        <span className="mt-0.5 size-icon-md flex-none animate-spin rounded-full border-[1.5px] border-accent border-t-transparent motion-reduce:animate-none motion-reduce:border-t-accent">
            <span className="sr-only">In progress: </span>
        </span>
    ) : (
        <span className="mt-0.5 size-icon-md flex-none rounded-full border-[1.5px] border-text-subtle">
            <span className="sr-only">Waiting: </span>
        </span>
    );
}
