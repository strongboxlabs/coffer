import { forwardRef, type HTMLAttributes } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from '@/lib/cn';

// Status badge — small round pill with a single character.
//   - cleared       ✓ on accent-soft     (matched against a statement)
//   - reconciling   • on accent-soft     (user is mid-reconciliation; functionally still uncleared but flagged)
//   - pending       P on amber          (SimpleFIN-style pending bank charge)
//   - scheduled     S on accent-soft    (future-dated, not yet posted)
//   - uncleared     (hollow ring)        (default; not yet matched)
//   - danger        ! on rose            (sync failures, validation errors)
//
// Vocabulary matches the DB's normalized recon status enum
// (uncleared / reconciling / cleared) — stored per-leg in
// `txn_leg_recon` (migration 171, ADR-0082; formerly
// `txn_headers.status`, migration 030). The status
// badge is also the click target for cycling that field — see
// RegisterPage.tsx for the cycle ordering.
//
// Width/height fixed at 1rem so a column of these aligns regardless
// of label content. Per ADR-0021 Rule 5.

const statusBadgeVariants = cva(
    'inline-flex items-center justify-center rounded-full font-bold leading-none',
    {
        variants: {
            // `default` is the register's badge. The phone draws the same badge, the same
            // marks and colours, in two sizes of its own: a 26px glyph in a card's gutter,
            // and a 22px one drawn inline while the register selects.
            size: {
                default: 'size-icon-md text-[0.625rem]',
                phone: 'size-control-26px text-[1.125rem]',
                phoneInline: 'size-control-22px text-base',
            },
            status: {
                // Cleared and Reconciling share one treatment on purpose: the
                // glyph is what tells them apart (check vs dot), so the colour
                // is free to be the app's own tone instead of a second hue.
                // Not Tailwind green: hue 142 would be the only thing in the
                // app at that hue, next to an accent at 172, and so reads as a
                // foreign green.
                cleared: 'bg-accent-soft text-accent-soft-text',
                // Reconciling: the accent-toned dot. This is the tone the
                // rest of the column is tuned AGAINST.
                reconciling: 'bg-accent-soft text-accent-soft-text border border-accent',
                pending: 'bg-state-warning-soft text-state-warning',
                scheduled: 'bg-accent-soft text-accent-soft-text',
                // Hollow ring — visible but explicitly "not done."
                // Border picks up the text-subtle token so it sits
                // calmly next to the filled states.
                uncleared: 'border border-text-subtle bg-transparent text-transparent',
                danger: 'bg-state-danger-soft text-state-danger',
            },
        },
        defaultVariants: { status: 'cleared', size: 'default' },
    },
);

const LABELS: Record<NonNullable<StatusBadgeProps['status']>, string> = {
    cleared: '✓',
    reconciling: '•',   // bullet, not a middot — a middot is a speck at 10px
    pending: 'P',
    scheduled: 'S',
    uncleared: '', // hollow ring — no glyph
    danger: '!',
};

const ARIA: Record<NonNullable<StatusBadgeProps['status']>, string> = {
    cleared: 'Cleared',
    reconciling: 'Reconciling',
    pending: 'Pending',
    scheduled: 'Scheduled',
    uncleared: 'Uncleared',
    danger: 'Failed',
};

export interface StatusBadgeProps
    extends HTMLAttributes<HTMLSpanElement>,
        VariantProps<typeof statusBadgeVariants> {}

export const StatusBadge = forwardRef<HTMLSpanElement, StatusBadgeProps>(
    function StatusBadge({ className, status, size, ...props }, ref) {
        const resolved = status ?? 'cleared';
        return (
            <span
                ref={ref}
                aria-label={ARIA[resolved]}
                role="img"
                className={cn(statusBadgeVariants({ status: resolved, size }), className)}
                {...props}
            >
                {LABELS[resolved]}
            </span>
        );
    },
);
