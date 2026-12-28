import { DESTINATIONS, type Destination } from '@/components/railDestinations';
import { pinKey } from '@/components/pinnedReportOrder';
import { findCatalogReport } from '@/routes/ledgers/reports/catalog';
import type { PinnedReport, ReportSpec } from '@/types/report';

/**
 * What the phone's Go-to sheet lists, top to bottom, in ONE array.
 *
 * The sheet stands in for the rail on the pages that hide it (the Overview and Reminders),
 * so it lists the rail's entries in the rail's order (ADR-0134 D3 and H2): the ledger
 * picker and Sync all, the destinations with the pinned reports beneath Reports, the
 * account list, then what the rail keeps at its head and foot (the System gear, Account
 * security, Sign out). The rail's gear sits above its ledger picker; here it joins the
 * footer entries, which are the ones that answer for the install and the reader rather
 * than for the ledger.
 *
 * Each kind draws itself and asks for its own data, so taking an entry out of this array
 * takes its requests with it. `divided` draws a heavier rule above the entry: where the
 * ledger's own entries end and the reader's and the install's begin.
 */
export type GoToEntry =
    | { kind: 'ledger' }
    | { kind: 'sync-all' }
    | { kind: 'destination'; destination: Destination }
    | { kind: 'pinned-reports' }
    | { kind: 'accounts' }
    | { kind: 'system'; divided: true }
    | { kind: 'account-security' }
    | { kind: 'sign-out' };

export const GO_TO_ENTRIES: readonly GoToEntry[] = [
    { kind: 'ledger' },
    { kind: 'sync-all' },
    ...DESTINATIONS.flatMap((destination): GoToEntry[] => (
        // Pinned reports hang directly beneath Reports, the one destination they belong to.
        destination.suffix === '/reports'
            ? [{ kind: 'destination', destination }, { kind: 'pinned-reports' }]
            : [{ kind: 'destination', destination }]
    )),
    { kind: 'accounts' },
    { kind: 'system', divided: true },
    { kind: 'account-security' },
    { kind: 'sign-out' },
];

/** A stable React key for an entry. */
export function goToEntryKey(entry: GoToEntry): string {
    return entry.kind === 'destination' ? `destination:${entry.destination.label}` : entry.kind;
}

/** One pinned report as the Go-to sheet draws it. */
export interface PinnedLink {
    key: string;
    label: string;
    spec: ReportSpec;
    /** Set for a saved report's pin. */
    savedId?: string;
}

/**
 * The two lists the rail draws from the reader's pins, each in the pins' order: pinned
 * catalog reports (which read as destinations) and pinned saved reports (a question the
 * reader wrote down). A catalog pin whose key this build does not know is dropped rather
 * than drawn as an entry that opens a retired report.
 */
export function pinnedLinks(all: readonly PinnedReport[]): { canned: PinnedLink[]; saved: PinnedLink[] } {
    const canned = all.flatMap((pin): PinnedLink[] => {
        if (pin.catalogKey === null) return [];
        const entry = findCatalogReport(pin.catalogKey);
        return entry ? [{ key: pinKey(pin), label: entry.name, spec: entry.spec }] : [];
    });
    const saved = all
        .filter((p) => p.savedReportId !== null && p.spec !== null)
        .map((pin): PinnedLink => ({
            key: pinKey(pin), label: pin.name ?? 'Report', spec: pin.spec!, savedId: pin.savedReportId!,
        }));
    return { canned, saved };
}
