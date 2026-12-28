import { Globe, FileText, Pencil, GitMerge } from 'lucide-react';

import { provenanceLabel } from '@/lib/registerRowFacts';

/**
 * Register provenance indicator (mig 107). Visualises the source
 * mechanism a transaction came from — online feed, file upload, or
 * manual entry — with an optional merge-winner overlay when other
 * rows were merged into this one.
 *
 * The icon is derived client-side from a register row's `origin`
 * (the icon-level mechanism) and `isMergeWinner` (the overlay) —
 * both universal `RegisterRowBase` fields, so the icon is
 * domain-agnostic. The full label (e.g. "SimpleFIN
 * sync · accepted") goes on the `title` attribute so hover + screen
 * readers carry the audit detail without crowding the visual.
 *
 * Slot semantics in the register row: leftmost narrow column,
 * uniform width across bank + investment registers so the column
 * line stays vertical. Compact (size-icon-xs icons) to keep the column
 * sub-text-line in height.
 */
export interface ProvenanceIconProps {
    origin: string;
    providerKey: string | null;
    isMergeWinner: boolean;
}

export function ProvenanceIcon({
    origin,
    providerKey,
    isMergeWinner,
}: ProvenanceIconProps) {
    const { Icon, hue } = pickIcon(origin);
    const fullLabel = provenanceLabel(origin, providerKey, isMergeWinner);
    return (
        <span
            className="relative inline-flex size-icon-xs items-center justify-center"
            title={fullLabel}
            aria-label={fullLabel}
        >
            <Icon className={`size-icon-xs ${hue}`} strokeWidth={2} aria-hidden />
            {isMergeWinner ? (
                // Merge-winner overlay: small chevron in the
                // upper-right, accent palette so it pops against
                // the muted provenance icon.
                <GitMerge
                    className="absolute -right-1 -top-1 size-icon-2xs text-accent"
                    strokeWidth={2.5}
                    aria-hidden
                />
            ) : null}
        </span>
    );
}

// The label text (the hover detail, with the provider when the row names one) is
// `provenanceLabel`'s; only the icon and its hue are chosen here.
function pickIcon(origin: string): {
    Icon: typeof Globe;
    hue: string;
} {
    switch (origin) {
        case 'online_import':
            return {
                Icon: Globe,
                // Muted blue — feed/online association without
                // grabbing attention. Same palette family the SPA
                // uses for accent.
                hue: 'text-accent/70',
            };
        case 'file_import':
            return {
                Icon: FileText,
                // Muted text, as a manual row's: amber only ever means a
                // warning, and a file import is not one (ADR-0035 as
                // amended 2026-11-03). The icon's shape tells it apart.
                hue: 'text-text-subtle',
            };
        case 'manual':
        default:
            return {
                Icon: Pencil,
                // Muted text — manual rows are the baseline; the
                // icon shouldn't draw eye away from the row content.
                hue: 'text-text-subtle',
            };
    }
}
