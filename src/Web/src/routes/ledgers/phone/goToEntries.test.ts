import { describe, expect, it } from 'vitest';

import { DESTINATIONS } from '@/components/railDestinations';
import { findCatalogReport } from '@/routes/ledgers/reports/catalog';
import type { PinnedReport } from '@/types/report';

import { GO_TO_ENTRIES, goToEntryKey, pinnedLinks } from './goToEntries';

describe('GO_TO_ENTRIES', () => {
    it('lists every rail destination once, in the rail\'s order, with the pinned reports directly under Reports', () => {
        const kinds = GO_TO_ENTRIES.map((e) => (e.kind === 'destination' ? e.destination.label : e.kind));
        expect(kinds).toEqual([
            'ledger', 'sync-all',
            'Overview', 'Budget', 'Structure', 'Reports', 'pinned-reports', 'Securities', 'Reminders', 'Settings',
            'accounts', 'system', 'account-security', 'sign-out',
        ]);
        const destinations = GO_TO_ENTRIES.flatMap((e) => (e.kind === 'destination' ? [e.destination] : []));
        expect(destinations).toEqual([...DESTINATIONS]);
    });

    it('gives every entry its own key', () => {
        const keys = GO_TO_ENTRIES.map(goToEntryKey);
        expect(new Set(keys).size).toBe(keys.length);
    });
});

describe('pinnedLinks', () => {
    const spec = findCatalogReport('transactions')!.spec;
    const pin = (over: Partial<PinnedReport>): PinnedReport => ({
        savedReportId: null, catalogKey: null, name: null, spec: null, sortOrder: 0, ...over,
    });

    it('splits catalog pins from saved ones, each in the pins\' order, and drops a retired catalog key', () => {
        const { canned, saved } = pinnedLinks([
            pin({ savedReportId: 'saved-2', name: 'Report B', spec }),
            pin({ catalogKey: 'net-worth' }),
            pin({ catalogKey: 'retired-report' }),
            pin({ savedReportId: 'saved-1', name: 'Report A', spec }),
            pin({ catalogKey: 'balances' }),
        ]);
        expect(canned.map((c) => c.label)).toEqual([findCatalogReport('net-worth')!.name, findCatalogReport('balances')!.name]);
        expect(saved.map((c) => [c.label, c.savedId])).toEqual([['Report B', 'saved-2'], ['Report A', 'saved-1']]);
    });

    it('leaves out a saved pin that carries no question to open', () => {
        expect(pinnedLinks([pin({ savedReportId: 'saved-1', name: 'Report A', spec: null })]).saved).toEqual([]);
    });

    it('names a saved pin with no name "Report"', () => {
        expect(pinnedLinks([pin({ savedReportId: 'saved-1', spec })]).saved.map((s) => s.label)).toEqual(['Report']);
    });
});
