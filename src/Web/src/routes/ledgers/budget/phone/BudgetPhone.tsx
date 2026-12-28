import { useMemo, useState, type ReactNode } from 'react';

import { useEffectiveLedger } from '@/components/useEffectiveLedger';
import { LedgerConversionNote } from '@/components/LedgerConversionNote';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { MainArea } from '@/components/ui/SidebarLayout';
import { Panel, PanelBody } from '@/components/ui/Panel';
import { monthLabel } from '@/lib/calendar';
import { cn } from '@/lib/cn';
import { useHideRail } from '@/lib/shellChrome';
import type { RateUnavailable } from '@/lib/types';

import { GoToMenu } from '../../phone/GoToMenu';
import { NoRateSheet } from '../../register/investment/phone/NoRate';
import { PhoneTitleBar } from '../../register/investment/phone/PhoneControls';
import { budgetTree, targetConflict } from '../budgetTree';
import { unsetLabel } from '../usualSpan';
import { useBudgetMonth, type BudgetMonth } from '../useBudgetMonth';
import { AllCategoriesPanel } from './AllCategoriesPanel';
import { ByCategoryPanel } from './ByCategoryPanel';
import { CategorySheet } from './CategorySheet';

const NOTE = cn('text-text-muted', PHONE_FIELD_TEXT.note);

/** A 44px bordered control of the month row. */
const MONTH_BUTTON =
    'flex h-control-44px flex-none items-center justify-center rounded border border-border bg-surface text-sm text-text hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';

/**
 * `/ledgers/:ledgerId/budget` on a phone (ADR-0135 D3, D4). It is the desktop page's other drawing over
 * the same hook (`useBudgetMonth`): the month in the URL, the month's read, the chart's inputs and the
 * target write are the desktop's, and none of them is copied here.
 *
 * What it draws: the rail is hidden and a Menu button opens the Go to sheet; under the title the
 * desktop's subtitle and its conversion note at 13px; a 44px month control that steps with `replace`
 * (the hook drops the param for the current month, so Back never walks months); then the same ladder of
 * states the desktop has, and when there is spending the All categories panel (figures first, then the
 * chart) and the By category panel (cards, and the Total).
 *
 * A TARGET IS SET IN A SHEET, one category at a time (the card opens it), and the month's fills (Copy
 * last month, the average fill) are a desk-only note. The sheet, the "no rate" sheet and the
 * version-conflict sheet are the page's, so a layout change holds still while any is open
 * (Modal holds the layout) and Back closes only the top one.
 */
export function BudgetPhone() {
    useHideRail();
    // The rail is what remembers the last ledger on the desktop, and it is not drawn here: the
    // same hook writes the memory, so a reload of the tab comes back to this ledger.
    useEffectiveLedger();
    // A version conflict on a target asks in a sheet, over the category's sheet.
    const budget = useBudgetMonth({ conflictPlacement: 'sheet' });
    const { ledgerId, year, month, isCurrentMonth, step, thisMonth, monthKey, conflict } = budget;

    return (
        <MainArea>
            <PhoneTitleBar
                ledgerId={ledgerId}
                ledgerName={null}
                accountName="Budget"
                leading={<GoToMenu />}
                onSelect={null}
                onMore={null}
            />
            <div className="relative min-h-0 flex-1">
                <div
                    role="region"
                    aria-label="Budget"
                    tabIndex={-1}
                    className="absolute inset-0 overflow-y-auto focus-visible:outline-none"
                >
                    <div className="space-y-4 px-4 pt-4">
                        <div className="space-y-1">
                            <p className={NOTE}>What you spent this month, beside what you usually spend.</p>
                            {/* The one ledger-level note on converted totals (ADR-0114 D7). */}
                            <LedgerConversionNote ledgerId={ledgerId} className={PHONE_FIELD_TEXT.note} />
                        </div>

                        <div className="flex items-center gap-2">
                            <button type="button" onClick={() => step(-1)} aria-label="Previous month" className={cn(MONTH_BUTTON, 'size-control-44px')}>
                                ‹
                            </button>
                            <span className="min-w-0 flex-1 text-center text-[0.9375rem] font-medium tabular-nums">
                                {monthLabel(year, month)}
                            </span>
                            <button type="button" onClick={() => step(1)} aria-label="Next month" className={cn(MONTH_BUTTON, 'size-control-44px')}>
                                ›
                            </button>
                            <button
                                type="button"
                                onClick={thisMonth}
                                disabled={isCurrentMonth}
                                className={cn(MONTH_BUTTON, 'px-3 disabled:cursor-not-allowed disabled:opacity-40')}
                            >
                                This month
                            </button>
                        </div>

                        {/* Keyed by the month: what a month opened (its expanded cards, its sheet) is not
                            another month's, whichever way the month changed, a step or a link. */}
                        <BudgetBody key={monthKey} budget={budget} />
                    </div>
                    {/* The end spacer: room under the last card, and the device's own chrome. */}
                    <div aria-hidden className="pt-3 pb-safe" />
                </div>
            </div>
            {conflict.dialog}
        </MainArea>
    );
}

/** The month's states and panels, and the sheets they open. Remounted for every month. */
function BudgetBody({ budget }: { budget: BudgetMonth }) {
    const {
        ledgerId, canEdit, year, month, monthKey, progressQuery, data, accountPaths, systemIds, chart, hot, span,
        notice, clearNotice, setTarget, targetPending, showMonthKey,
    } = budget;
    // Many cards can be open at once; one category's sheet at a time.
    const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
    const [openId, setOpenId] = useState<string | null>(null);
    // The missing rates a tapped "no rate" figure names, in the sheet over whatever is open.
    const [noRate, setNoRate] = useState<readonly RateUnavailable[] | null>(null);
    const tree = useMemo(() => (data ? budgetTree(data.rows) : null), [data]);

    const toggle = (categoryId: string) => setExpanded((prev) => {
        const next = new Set(prev);
        if (!next.delete(categoryId)) next.add(categoryId);
        return next;
    });
    const open = (categoryId: string) => {
        // One category's refusal never sits in another's sheet.
        clearNotice();
        setOpenId(categoryId);
    };

    // A row that is gone after a refetch has no sheet to show.
    const openRow = openId === null || data === undefined ? undefined : data.rows.find((r) => r.categoryId === openId);
    if (openId !== null && data !== undefined && openRow === undefined) setOpenId(null);

    const name = monthLabel(year, month);
    let content: ReactNode;
    if (progressQuery.isPending) {
        content = <Panel><PanelBody><p className="text-sm text-text-muted">Loading…</p></PanelBody></Panel>;
    } else if (progressQuery.isError) {
        content = (
            <Panel><PanelBody>
                <p role="alert" className="text-sm text-state-danger">Could not load spending for {name}.</p>
            </PanelBody></Panel>
        );
    } else if (data && data.actualTotal === 0 && data.latestMonthWithSpending) {
        // Nothing this month, but there IS data. Say where it is and offer the jump rather than
        // silently redirecting.
        content = <NothingThisMonth name={name} latest={data.latestMonthWithSpending} onGo={showMonthKey} />;
    } else if (!data || data.rows.length === 0 || tree === null) {
        content = (
            <EmptyState
                message={`Nothing spent in ${name}`}
                hint="Categorised spending shows up here as soon as there is some."
            />
        );
    } else {
        content = (
            <>
                {chart ? (
                    <AllCategoriesPanel ledgerId={ledgerId} data={data} chart={chart} span={span} onNoRate={setNoRate} />
                ) : null}
                <ByCategoryPanel
                    data={data}
                    tree={tree}
                    span={span}
                    monthName={name}
                    canEdit={canEdit}
                    hot={hot}
                    accountPaths={accountPaths}
                    systemIds={systemIds}
                    expanded={expanded}
                    onToggle={toggle}
                    onOpen={open}
                    onNoRate={setNoRate}
                />
            </>
        );
    }

    return (
        <>
            <div className="space-y-4">{content}</div>
            {data !== undefined && tree !== null && openRow !== undefined ? (
                <CategorySheet
                    key={openRow.categoryId}
                    row={openRow}
                    path={accountPaths.get(openRow.categoryId) ?? openRow.name}
                    blocker={targetConflict(data.rows, openRow.categoryId)}
                    hasKids={(tree.childrenOf.get(openRow.categoryId)?.length ?? 0) > 0}
                    scaleMax={tree.scaleMax}
                    currency={data.currencyCode}
                    canEdit={canEdit}
                    ledgerId={ledgerId}
                    monthKey={monthKey}
                    usualWords={unsetLabel(span, name)}
                    notice={notice}
                    targetPending={targetPending}
                    // A write that was made, or a conflict settled with Use current, closes the sheet; a
                    // refusal leaves it open with its sentence printed.
                    onSetTarget={(amount, version) => setTarget(openRow.categoryId, amount, version, {
                        onSuccess: () => setOpenId(null),
                    })}
                    onNoRate={setNoRate}
                    onClose={() => setOpenId(null)}
                />
            ) : null}
            {noRate !== null ? <NoRateSheet missing={noRate} onClose={() => setNoRate(null)} /> : null}
        </>
    );
}

/** A month with nothing spent in it, when another month has spending: where it is, and a 48px jump to it. */
function NothingThisMonth({ name, latest, onGo }: { name: string; latest: string; onGo: (monthKey: string) => void }) {
    const latestName = monthLabel(Number(latest.slice(0, 4)), Number(latest.slice(5, 7)));
    return (
        <EmptyState
            message={`Nothing spent in ${name}`}
            hint={`The most recent month with spending is ${latestName}.`}
            action={(
                <Button variant="secondary" size="touch" className="text-accent" onClick={() => onGo(latest)}>
                    Go to {latestName}
                </Button>
            )}
        />
    );
}
