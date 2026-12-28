import { describe, expect, it, vi } from 'vitest';

import { SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';

import {
    buildBillsModel, billsRowKey, occurrenceRowFacts, occurrenceRowItems, overdueRowFacts, overdueRowItems,
    type BillsRowHandlers,
} from './billsModel';
import { overdueBySeries } from './attention';
import { occurrence, series, TODAY } from './homeTestFixtures';

// The pure model behind the Bills widget (desktop) and the phone's Bills panel. The widget's own
// tests (HomePage.test.tsx, BillsWidget.versions.test.tsx) pin the drawn rows; these pin the data.

const base = {
    today: TODAY,
    autoPostEnabled: false,
    horizonDays: 14,
    rowLimit: 8,
    includeIncome: true,
    showPosted: false,
} as const;

const handlers = (canEdit: boolean): BillsRowHandlers & { calls: string[] } => {
    const calls: string[] = [];
    return {
        canEdit,
        calls,
        onAct: (o) => calls.push(`act:${o.date}`),
        onEdit: (id) => calls.push(`edit:${id}`),
        onOpenReminders: () => calls.push('open'),
    };
};

describe('buildBillsModel', () => {
    it('groups overdue, today, the next seven days and later, in that order', () => {
        const agenda = [
            occurrence({ reminderId: 's-1', date: '2026-03-01' }),
            occurrence({ reminderId: 's-2', date: TODAY }),
            occurrence({ reminderId: 's-3', date: '2026-03-15' }),
            occurrence({ reminderId: 's-4', date: '2026-03-20' }),
        ];
        const model = buildBillsModel({ ...base, agenda, reminders: [] });
        expect(model.shown.map((g) => g.label)).toEqual(['Overdue', 'Today', 'Next 7 days', expect.stringMatching(/^Later · to /)]);
        expect(model.total).toBe(4);
        expect(model.hidden).toBe(0);
    });

    it('runs the row limit across the groups in order, so overdue is never the part cut', () => {
        const agenda = [
            occurrence({ reminderId: 's-1', date: '2026-03-01' }),
            occurrence({ reminderId: 's-2', date: '2026-03-02' }),
            occurrence({ reminderId: 's-3', date: TODAY }),
            occurrence({ reminderId: 's-4', date: '2026-03-14' }),
        ];
        const model = buildBillsModel({ ...base, rowLimit: 3, agenda, reminders: [] });
        expect(model.shown.map((g) => [g.label, g.rows.length])).toEqual([['Overdue', 2], ['Today', 1]]);
        expect(model.total).toBe(4);
        expect(model.hidden).toBe(1);
    });

    it('drops income when asked, keeping anything that is not positive', () => {
        const agenda = [
            occurrence({ reminderId: 's-1', date: TODAY, amount: -20 }),
            occurrence({ reminderId: 's-2', date: TODAY, amount: 0 }),
            occurrence({ reminderId: 's-3', date: TODAY, amount: 30 }),
        ];
        expect(buildBillsModel({ ...base, includeIncome: false, agenda, reminders: [] }).total).toBe(2);
        expect(buildBillsModel({ ...base, includeIncome: true, agenda, reminders: [] }).total).toBe(3);
    });

    it('shows posted and skipped occurrences only when asked', () => {
        const agenda = [
            occurrence({ reminderId: 's-1', date: TODAY }),
            occurrence({ reminderId: 's-2', date: TODAY, kind: 'scheduled' }),
            occurrence({ reminderId: 's-3', date: TODAY, kind: 'skipped' }),
        ];
        expect(buildBillsModel({ ...base, showPosted: false, agenda, reminders: [] }).total).toBe(1);
        expect(buildBillsModel({ ...base, showPosted: true, agenda, reminders: [] }).total).toBe(3);
    });

    it('marks an occurrence the job will post, and only while the job is on', () => {
        const agenda = [occurrence({ date: '2026-03-13', autoPost: { excludedReason: null } })];
        const on = buildBillsModel({ ...base, autoPostEnabled: true, agenda, reminders: [] });
        const off = buildBillsModel({ ...base, autoPostEnabled: false, agenda, reminders: [] });
        expect(on.shown[0]!.rows[0]).toMatchObject({ kind: 'occurrence', auto: true });
        expect(off.shown[0]!.rows[0]).toMatchObject({ kind: 'occurrence', auto: false });
    });

    it('takes an overdue series\' amount from its earliest occurrence, else the series, else 0', () => {
        const reminders = [series({ id: 's-old', amount: -77, nextDueDate: '2025-01-01', currencyCode: 'USD' })];
        const agenda = [occurrence({ reminderId: 's-1', date: '2026-03-01', amount: -12 })];
        const model = buildBillsModel({ ...base, agenda, reminders });
        const rows = overdueBySeries(agenda, reminders, TODAY);
        const inWindow = rows.find((r) => r.reminderId === 's-1');
        const beforeWindow = rows.find((r) => r.reminderId === 's-old');
        expect(model.amountOf(inWindow!)).toBe(-12);
        expect(model.amountOf(beforeWindow!)).toBe(-77);
        expect(model.amountOf({ ...beforeWindow!, reminderId: 'unknown' })).toBe(0);
    });

    it('keys an occurrence by its series, date and whether it is posted, and an overdue series by its id', () => {
        const due = { kind: 'occurrence' as const, occ: occurrence({ reminderId: 's-1', date: TODAY }), auto: false };
        const posted = { kind: 'occurrence' as const, occ: occurrence({ reminderId: 's-1', date: TODAY, kind: 'scheduled' }), auto: false };
        const skipped = { kind: 'occurrence' as const, occ: occurrence({ reminderId: 's-1', date: TODAY, kind: 'skipped' }), auto: false };
        expect(billsRowKey(due)).toBe(`s-1_${TODAY}_due`);
        expect(billsRowKey(posted)).toBe(`s-1_${TODAY}_posted`);
        // A skip and its undo keep the row.
        expect(billsRowKey(skipped)).toBe(billsRowKey(due));
        const [overdue] = overdueBySeries([occurrence({ reminderId: 's-9', date: '2026-03-01' })], [], TODAY);
        expect(billsRowKey({ kind: 'overdue', series: overdue! })).toBe('s-9');
    });
});

describe('row facts and items', () => {
    it('gives an overdue series a currency from its earliest occurrence, else from the series, else none', () => {
        const reminders = [
            series({ id: 's-old', nextDueDate: '2025-01-01', currencyCode: 'KWD' }),
            series({ id: 's-none', nextDueDate: '2025-01-01', currencyCode: null }),
        ];
        const agenda = [occurrence({ reminderId: 's-1', date: '2026-03-01', currencyCode: 'JPY' })];
        const rows = overdueBySeries(agenda, reminders, TODAY);
        const byId = (id: string) => overdueRowFacts(rows.find((r) => r.reminderId === id)!, reminders);
        expect(byId('s-1').currency).toBe('JPY');
        expect(byId('s-old')).toMatchObject({ currency: 'KWD', since: '2025-01-01', earliest: null });
        expect(byId('s-none').currency).toBeNull();
    });

    it.each(Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[])('reads an estimate from the occurrence in %s only while it has a currency', (code) => {
        const estimating = { estimate: { amount: -45, requestedSampleCount: 3, availableSampleCount: 3, unavailableReason: null } };
        const withCurrency = occurrenceRowFacts(occurrence({ currencyCode: code, ...estimating }), false);
        const withoutCurrency = occurrenceRowFacts(occurrence({ currencyCode: null, ...estimating }), false);
        expect(withCurrency.estimate).toBe('Estimated from the last 3 occurrences');
        expect(withCurrency.currency).toBe(code);
        expect(withoutCurrency.estimate).toBeNull();
        expect(occurrenceRowFacts(occurrence({ currencyCode: code }), false).estimate).toBeNull();
    });

    it('is a person\'s to post only for an un-acted reminder the job will not post', () => {
        expect(occurrenceRowFacts(occurrence({ kind: 'reminder' }), false).manual).toBe(true);
        expect(occurrenceRowFacts(occurrence({ kind: 'reminder' }), true).manual).toBe(false);
        expect(occurrenceRowFacts(occurrence({ kind: 'skipped' }), false).manual).toBe(false);
        expect(occurrenceRowFacts(occurrence({ kind: 'scheduled' }), false).manual).toBe(false);
    });

    it('offers an overdue series with several occurrences four items, in the desktop\'s words and order', () => {
        const reminders = [series({ id: 's-1' })];
        const agenda = [
            occurrence({ reminderId: 's-1', date: '2026-03-01' }),
            occurrence({ reminderId: 's-1', date: '2026-03-05' }),
            occurrence({ reminderId: 's-1', date: '2026-03-09' }),
        ];
        const [row] = overdueBySeries(agenda, reminders, TODAY);
        const h = handlers(true);
        const items = overdueRowItems(row!, reminders, h);
        expect(items.map((i) => [i.id, i.label])).toEqual([
            ['act', 'Post or skip…'],
            ['latest', 'Post the latest (skips 2 earlier)…'],
            ['edit', 'Edit series…'],
            ['open', 'Open in Reminders'],
        ]);
        items[0]!.onSelect();
        items[1]!.onSelect();
        items[2]!.onSelect();
        items[3]!.onSelect();
        expect(h.calls).toEqual(['act:2026-03-01', 'act:2026-03-09', 'edit:s-1', 'open']);
    });

    it('offers a viewer only Open in Reminders', () => {
        const reminders = [series({ id: 's-1' })];
        const [row] = overdueBySeries([occurrence({ reminderId: 's-1', date: '2026-03-01' })], reminders, TODAY);
        expect(overdueRowItems(row!, reminders, handlers(false)).map((i) => i.id)).toEqual(['open']);
        expect(occurrenceRowItems(occurrence({}), true, handlers(false)).map((i) => i.id)).toEqual(['open']);
    });

    it('offers an occurrence Post or skip… only when it is a person\'s to post', () => {
        const mine = occurrenceRowItems(occurrence({}), true, handlers(true));
        const jobs = occurrenceRowItems(occurrence({}), false, handlers(true));
        expect(mine.map((i) => i.id)).toEqual(['act', 'edit', 'open']);
        expect(jobs.map((i) => i.id)).toEqual(['edit', 'open']);
    });

    it('does not offer a series that the list no longer holds an Edit series…', () => {
        const [row] = overdueBySeries([occurrence({ reminderId: 's-gone', date: '2026-03-01' })], [], TODAY);
        const onEdit = vi.fn();
        const items = overdueRowItems(row!, [], { ...handlers(true), onEdit });
        expect(items.map((i) => i.id)).toEqual(['act', 'open']);
        expect(onEdit).not.toHaveBeenCalled();
    });
});
