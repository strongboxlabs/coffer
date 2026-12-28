import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';

import type { StubbedCall } from '@/lib/annotations/fetchStub';
import type { BalanceForecastAccount } from '@/lib/types';
import type { ReportResult, ReportRow } from '@/types/report';

import { PROJECTION_LEGEND } from '../../budget/cumulative';
import { emptyReport, forecastOf, panelOf } from './homePhoneFixtures';
import { budget, homeStub, installHomePhoneHarness, layoutWith, renderHomePhone } from './homePhoneTestKit';
import { renderHome } from '../homeTestFixtures';

installHomePhoneHarness();

// The widgets that draw compact forms on a phone whatever their panel's width (ADR-0134 H6): the phone's
// panels are 358 to 380px wide, past the container query (`@xs`, 320px) that makes the desktop pick
// its compact forms, so the phone says so through `HomeContext.phone`.

const kindRow = (period: string, kind: 'Income' | 'Expense', amount: number): ReportRow => ({
    period, groupId: null, groupName: kind.toLowerCase(), groupPath: [kind.toLowerCase()], parentId: null, amount, currencyCode: 'USD', kind,
});

const cashFlow = (): ReportResult => ({
    ...emptyReport(),
    rows: [kindRow('2026-02', 'Income', 100), kindRow('2026-02', 'Expense', -60), kindRow('2026-03', 'Income', 100), kindRow('2026-03', 'Expense', -60)],
    periodTotals: [{ period: '2026-02', amount: 40 }, { period: '2026-03', amount: 40 }],
    groupTotals: [{ groupName: 'income', amount: 200 }, { groupName: 'expense', amount: -120 }],
    total: 80,
} as ReportResult);

const summary = (call: StubbedCall) => (call.search.get('groupBy') === 'CategoryKind' ? cashFlow() : emptyReport());

describe('Cash flow on a phone', () => {
    it('keeps the table to its below-@xs columns: no Last month, the small size, whatever the panel width', async () => {
        homeStub({ summary });
        renderHomePhone();
        const widget = await panelOf(/^Cash flow/);
        const table = await within(widget).findByRole('table');
        const lastMonth = within(table).getByRole('columnheader', { name: 'Last month' });
        expect(lastMonth.className).toContain('hidden');
        expect(lastMonth.className).not.toContain('@xs/panel:table-cell');
        expect(table.className).toContain('text-xs');
        expect(table.className).not.toContain('@xs/panel:text-sm');
    });

    it('prints its note at the phone\'s 13px note size', async () => {
        homeStub({ summary });
        renderHomePhone();
        const widget = await panelOf(/^Cash flow/);
        const note = await within(widget).findByText('Income and expense categories; transfers excluded.');
        expect(note).toHaveClass('text-[0.8125rem]');
    });

    it('is unchanged on the desktop page: the table keeps its container-query columns', async () => {
        homeStub({ summary });
        renderHome();
        const heading = await screen.findByRole('heading', { level: 2, name: /^Cash flow/ });
        const widget = heading.closest('[id^="home-widget-"]') as HTMLElement;
        const table = await within(widget).findByRole('table');
        const lastMonth = within(table).getByRole('columnheader', { name: 'Last month' });
        expect(lastMonth.className).toContain('@xs/panel:table-cell');
        expect(table.className).toContain('@xs/panel:text-sm');
    });
});

describe('Cash ahead on a phone', () => {
    it('gives each account name a line of its own, whatever the panel width', async () => {
        const accounts: BalanceForecastAccount[] = [forecastOf('acct-checking', 'Checking A')];
        homeStub({
            prefs: layoutWith({ 'cash-forecast': { visible: true } }),
            forecast: { accounts, combined: null, includesEstimates: false, overdueOnDay1: 0, excluded: [], rateUnavailable: [] },
        });
        renderHomePhone();
        const widget = await panelOf(/^Cash ahead/);
        const name = await within(widget).findByRole('rowheader', { name: /Checking A/ });
        expect(name.className).toContain('col-span-full');
        expect(name.className).not.toContain('@max-[22.5rem]/panel:col-span-full');
    });
});

// Notes and legends print at the phone's 13px note size: This month's legend and its "Over the
// mark" block, and Net worth's notes, as Cash flow's and Cash ahead's do.

const spendRow = (categoryId: string, name: string, actual: number, mark: number) => ({
    categoryId, name, parentId: null, actual, typical: mark, target: null, targetCurrencyCode: null, targetVersion: 0, mark,
});

/** A month with a bill scheduled after today (a legend line) and a category over its mark. */
const monthWithScheduledBill = () => budget({
    actualTotal: 100,
    rows: [spendRow('cat-a', 'Category A', 60, 10)],
    dailyActual: [{ categoryId: 'cat-a', day: 5, amount: 60 }, { categoryId: 'cat-a', day: 20, amount: 40 }],
    scheduledTotal: 40,
});

describe('This month on a phone', () => {
    it('prints its legend and the rows of its "Over the mark" block at the 13px note size, and the caption at 10px', async () => {
        homeStub({ budget: monthWithScheduledBill() });
        renderHomePhone();
        const widget = await panelOf(/^This month/);

        const legend = await within(widget).findByText(PROJECTION_LEGEND);
        expect(legend).toHaveClass('text-[0.8125rem]');
        expect(legend).not.toHaveClass('text-xs');
        // The caption is a caption, as the rows' group captions are: the desktop's 10px, not a note
        // the rows under it are the notes.
        const caption = within(widget).getByText('Over the mark');
        expect(caption).toHaveClass('text-[0.625rem]');
        expect(caption.className).not.toContain('text-[0.8125rem]');
        expect(caption.parentElement).toHaveClass('text-[0.8125rem]');
        expect(caption.parentElement?.className).not.toContain('text-xs');
    });

    it('is unchanged on the desktop page: the legend is 12px and the caption 10px', async () => {
        homeStub({ budget: monthWithScheduledBill() });
        renderHome();
        const heading = await screen.findByRole('heading', { level: 2, name: /^This month/ });
        const widget = heading.closest('[id^="home-widget-"]') as HTMLElement;

        const legend = await within(widget).findByText(PROJECTION_LEGEND);
        expect(legend).toHaveClass('text-xs');
        expect(legend.className).not.toContain('text-[0.8125rem]');
        const caption = within(widget).getByText('Over the mark');
        expect(caption).toHaveClass('text-[0.625rem]');
        expect(caption.parentElement).toHaveClass('text-xs');
    });
});

const monthEnd = (asOf: string, netWorth: number | null) => ({
    asOf: `${asOf}T23:59:59.999999Z`, netWorth, unpricedSecurityCount: 0, noHistory: false, rateUnavailable: [],
    assets: null, liabilities: null, change: null,
});
const netWorthHistory = (points: ReturnType<typeof monthEnd>[]) => ({
    fromUtc: '', toUtc: '', interval: 'month', currencyCode: 'USD', previous: null, excludedAccounts: [], points,
});

describe('Net worth on a phone', () => {
    it('prints the "after three month-ends" line and the "no history" line at the 13px note size', async () => {
        homeStub({
            overview: { comparison: { since: '2026-02-28', netWorth: { then: 0, change: 0 }, noHistory: true, rateUnavailable: [] } },
        });
        renderHomePhone();
        const widget = await panelOf(/^Net worth/);

        const history = await within(widget).findByText(/Net worth history appears after three month-ends/);
        expect(history).toHaveClass('text-[0.8125rem]');
        expect(history).not.toHaveClass('text-xs');
        const none = within(widget).getByText(/no history at/);
        expect(none).toHaveClass('text-[0.8125rem]');
        expect(none).not.toHaveClass('text-xs');
    });

    it('prints the selected month-end line at the 13px note size', async () => {
        const stub = homeStub();
        stub.on('GET', /\/reports\/net-worth-history$/, netWorthHistory([
            monthEnd('2025-11-30', 700), monthEnd('2025-12-31', 800), monthEnd('2026-01-31', 850),
            monthEnd('2026-02-28', 900), monthEnd('2026-03-12', 1_000),
        ]));
        renderHomePhone();
        const widget = await panelOf(/^Net worth/);

        const selected = await within(widget).findByText(/^Selected Feb 28/);
        expect(selected).toHaveClass('text-[0.8125rem]');
        expect(selected).not.toHaveClass('text-xs');
    });

    it('is unchanged on the desktop page: the same notes are 12px', async () => {
        const stub = homeStub();
        stub.on('GET', /\/reports\/net-worth-history$/, netWorthHistory([
            monthEnd('2025-11-30', 700), monthEnd('2025-12-31', 800), monthEnd('2026-01-31', 850),
            monthEnd('2026-02-28', 900), monthEnd('2026-03-12', 1_000),
        ]));
        renderHome();
        const heading = await screen.findByRole('heading', { level: 2, name: 'Net worth' });
        const widget = heading.closest('[id^="home-widget-"]') as HTMLElement;

        const selected = await within(widget).findByText(/^Selected Feb 28/);
        expect(selected).toHaveClass('text-xs');
        expect(selected.className).not.toContain('text-[0.8125rem]');
    });
});
