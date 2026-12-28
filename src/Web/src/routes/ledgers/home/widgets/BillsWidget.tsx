import { useCallback, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';

import { Button } from '@/components/ui/Button';
import { ContextMenu, type ContextMenuAnchor } from '@/components/ui/ContextMenu';
import { RowActionsButton } from '@/components/ui/RowActionsButton';
import { useFocusHandOff, useRowRemovalFocus } from '@/components/ui/rowRemovalFocus';
import { SkeletonRows } from '@/components/ui/Skeleton';
import { cn } from '@/lib/cn';
import { formatLedgerDateCompact } from '@/lib/dates';
import type { ReminderSummary, UpcomingOccurrence } from '@/lib/types';

import { ReminderEditorDialog } from '../../reminders/ReminderEditorDialog';
import { ReminderOccurrenceModal } from '../../reminders/ReminderOccurrenceModal';
import { useUnskipOccurrence } from '../../reminders/useUnskipOccurrence';
import type { OverdueSeries } from '../attention';
import {
    billsRowKey, buildBillsModel, occurrenceRowFacts, occurrenceRowItems, overdueRowFacts, overdueRowItems,
    type BillsGroup, type BillsRowHandlers,
} from '../billsModel';
import { useHome, useWidgetFrame, widgetDomId } from '../homeContext';
import { Money } from '../Money';
import { NoRemindersYet } from '../NoRemindersYet';
import { useAgenda, useReminderList, useSchedules } from '../queries';
import { BILLS_ROW_ACCOUNT, BILLS_ROW_AMOUNT, BILLS_ROW_BREAK, BILLS_ROW_INDENT, ROW_ACTION } from '../rows';
import { WidgetError, WidgetPanel } from '../WidgetPanel';

// A row is one line where the container step in ../rows holds it. Below it, two: the
// date, payee and amount, then the account under the payee with the actions, so the
// payee keeps its width. The order classes move the pieces between the two layouts.
const ROW = 'group flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-1 text-sm';
const ROW_PAYEE = 'order-1 min-w-0 flex-1 truncate';
const ROW_AMOUNT = BILLS_ROW_AMOUNT;
const ROW_BREAK = BILLS_ROW_BREAK;
const ROW_INDENT = BILLS_ROW_INDENT;
const ROW_ACCOUNT = BILLS_ROW_ACCOUNT;
const ROW_ACTIONS = 'order-5';
const ROW_MENU = 'order-6';

/**
 * Reminders due: overdue (one row per series), today, the next seven days, and later
 * to the horizon. Post or skip… opens the Reminders page's own occurrence dialog, so
 * nothing changes in one click. An occurrence the auto-post job will post reads
 * "auto-posts" on a muted row; any other is a person's to post.
 */
export function BillsWidget() {
    const home = useHome();
    const frame = useWidgetFrame();
    const agenda = useAgenda(home.ledgerId, home.today);
    const reminders = useReminderList(home.ledgerId);
    const schedules = useSchedules(home.ledgerId);
    const [acting, setActing] = useState<UpcomingOccurrence | null>(null);
    const [editing, setEditing] = useState<string | null>(null);

    const horizon = Number(frame.settings.horizonDays ?? 14);
    const rowLimit = Number(frame.settings.rows ?? 8);
    const includeIncome = frame.settings.includeIncome !== false;
    const showPosted = frame.settings.showPosted === true;

    const link = (
        <Link to="/ledgers/$ledgerId/reminders" params={{ ledgerId: home.ledgerId }} className="text-xs font-medium text-accent hover:underline">
            Calendar →
        </Link>
    );
    const title = <>Bills &amp; income <span className="font-normal text-text-muted">· overdue + {horizon} days</span></>;

    if (agenda.isError || reminders.isError) {
        return (
            <WidgetPanel title={title} link={link}>
                <WidgetError
                    what="bills"
                    error={agenda.error ?? reminders.error}
                    onRetry={() => { void agenda.refetch(); void reminders.refetch(); }}
                />
            </WidgetPanel>
        );
    }
    if (agenda.isPending || reminders.isPending || schedules.isPending) {
        return <WidgetPanel title={title} link={link}><SkeletonRows rows={rowLimit} label="Loading bills" /></WidgetPanel>;
    }

    const { shown, total, hidden, last, amountOf } = buildBillsModel({
        agenda: agenda.data,
        reminders: reminders.data,
        today: home.today,
        autoPostEnabled: schedules.data?.['reminder-auto-post']?.enabled === true,
        horizonDays: horizon,
        rowLimit,
        includeIncome,
        showPosted,
    });

    return (
        <WidgetPanel title={title} link={link}>
            {total === 0 ? (
                <EmptyBills reminders={reminders.data} last={last} />
            ) : (
                <div>
                    <BillsGroups
                        shown={shown}
                        amountOf={amountOf}
                        reminders={reminders.data}
                        onAct={setActing}
                        onEdit={setEditing}
                    />
                    {hidden > 0 ? (
                        <p className="border-t border-border/60 px-4 py-2 text-xs text-text-muted">
                            +{hidden} more ·{' '}
                            <Link to="/ledgers/$ledgerId/reminders" params={{ ledgerId: home.ledgerId }} className="font-medium text-accent hover:underline">
                                Reminders →
                            </Link>
                        </p>
                    ) : null}
                </div>
            )}
            {!home.canEdit ? (
                <p className="border-t border-border/60 px-4 py-2 text-xs text-text-muted">View only: an owner or editor posts reminders.</p>
            ) : null}
            {acting ? (
                <ReminderOccurrenceModal ledgerId={home.ledgerId} occ={acting} onClose={() => setActing(null)} onActed={() => setActing(null)} />
            ) : null}
            {editing ? (
                <ReminderEditorDialog ledgerId={home.ledgerId} reminderId={editing} onClose={() => setEditing(null)} onSaved={() => setEditing(null)} />
            ) : null}
        </WidgetPanel>
    );
}

/**
 * The groups of rows. A row posted or skipped leaves its group (an overdue series
 * caught up, an occurrence no longer due), and its Post or skip… and kebab with it:
 * focus goes to the same control on the next row, else the previous row, else the
 * widget's panel, as To review's does (ADR-0023 §L).
 */
function BillsGroups({ shown, amountOf, reminders, onAct, onEdit }: {
    shown: readonly BillsGroup[];
    amountOf: (s: OverdueSeries) => number;
    reminders: readonly ReminderSummary[];
    onAct: (occ: UpcomingOccurrence) => void;
    onEdit: (reminderId: string) => void;
}) {
    const frame = useWidgetFrame();
    const drawn = shown.flatMap((g) => g.rows.map(billsRowKey));
    const panelId = widgetDomId(frame.widget.id);
    const panel = useMemo(() => ({ get current() { return document.getElementById(panelId); } }), [panelId]);
    const actControl = useRowRemovalFocus(drawn, panel);
    const menuControl = useRowRemovalFocus(drawn, panel);
    return (
        <>
            {shown.map((g) => (
                <section key={g.label} aria-label={g.label}>
                    <h3 className="px-4 pt-2 text-[0.625rem] font-semibold uppercase tracking-wider text-text-subtle">{g.label}</h3>
                    <ul>
                        {g.rows.map((row) => {
                            const key = billsRowKey(row);
                            return row.kind === 'overdue'
                                ? <OverdueRow key={key} series={row.series} amount={amountOf(row.series)} reminders={reminders}
                                    onAct={onAct} onEdit={onEdit} actRef={actControl(key)} menuRef={menuControl(key)} />
                                : <OccurrenceRow key={key} occ={row.occ} auto={row.auto} onAct={onAct} onEdit={onEdit}
                                    actRef={actControl(key)} menuRef={menuControl(key)} />;
                        })}
                    </ul>
                </section>
            ))}
        </>
    );
}

function EmptyBills({ reminders, last }: { reminders: readonly ReminderSummary[]; last: string }) {
    if (reminders.some((r) => r.isActive)) {
        return <p className="p-4 text-sm text-text-muted">Nothing due through {formatLedgerDateCompact(last)}.</p>;
    }
    return <NoRemindersYet />;
}

function OverdueRow({ series, amount, reminders, onAct, onEdit, actRef, menuRef }: {
    series: OverdueSeries;
    amount: number;
    reminders: readonly ReminderSummary[];
    onAct: (occ: UpcomingOccurrence) => void;
    onEdit: (reminderId: string) => void;
    /** Post or skip…'s and the kebab's refs, for when the row leaves (useRowRemovalFocus). */
    actRef: (el: HTMLElement | null) => void;
    menuRef: (el: HTMLElement | null) => void;
}) {
    const home = useHome();
    const navigate = useNavigate();
    const [menu, setMenu] = useState<ContextMenuAnchor | null>(null);
    const { name, earliest, currency, estimate, since } = overdueRowFacts(series, reminders);
    const items = overdueRowItems(series, reminders, {
        canEdit: home.canEdit, onAct, onEdit,
        onOpenReminders: () => void navigate({ to: '/ledgers/$ledgerId/reminders', params: { ledgerId: home.ledgerId } }),
    } satisfies BillsRowHandlers);
    return (
        <li
            className={cn(ROW, 'bg-state-warning-soft/40 shadow-[inset_3px_0_0_var(--color-state-warning)]')}
            onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY }); }}
        >
            <span className="w-fixed-48px shrink-0 font-mono text-xs tabular-nums text-text-subtle">
                {earliest ? formatLedgerDateCompact(earliest.date) : formatLedgerDateCompact(since!)}
            </span>
            <span className={ROW_PAYEE} title={name}>
                {name}
                <span className="text-text-muted">
                    {' · '}
                    {since ? <>overdue since {formatLedgerDateCompact(since)}</> : <span className="text-state-warning">{series.count} overdue</span>}
                </span>
            </span>
            <span aria-hidden className={ROW_BREAK} />
            <span aria-hidden className={ROW_INDENT} />
            <span className={ROW_ACCOUNT} title={earliest?.sourceAccountName ?? undefined}>
                {earliest?.sourceAccountName ?? '—'}
            </span>
            <span className={cn(ROW_AMOUNT, 'font-mono tabular-nums text-text-muted')}>
                {estimate !== null ? <span title={estimate}>≈ </span> : null}
                <Money amount={amount} currency={currency} tone="muted" className="font-normal" />
            </span>
            {home.canEdit && earliest ? (
                <Button ref={actRef} variant="link" size="xs" className={cn(ROW_ACTIONS, ROW_ACTION)} onClick={() => onAct(earliest)}>Post or skip…</Button>
            ) : null}
            <span className={ROW_MENU}><RowActionsButton ref={menuRef} label={`Actions for ${name}`} onOpen={setMenu} /></span>
            {menu ? <ContextMenu anchor={menu} items={items} onClose={() => setMenu(null)} /> : null}
        </li>
    );
}

function OccurrenceRow({ occ, auto, onAct, onEdit, actRef, menuRef }: {
    occ: UpcomingOccurrence;
    auto: boolean;
    onAct: (occ: UpcomingOccurrence) => void;
    onEdit: (reminderId: string) => void;
    /** Post or skip…'s and the kebab's refs, for when the row leaves (useRowRemovalFocus). */
    actRef: (el: HTMLElement | null) => void;
    menuRef: (el: HTMLElement | null) => void;
}) {
    const home = useHome();
    const navigate = useNavigate();
    const [menu, setMenu] = useState<ContextMenuAnchor | null>(null);
    const { name, currency, estimate, manual } = occurrenceRowFacts(occ, auto);
    const items = occurrenceRowItems(occ, manual, {
        canEdit: home.canEdit, onAct, onEdit,
        onOpenReminders: () => void navigate({ to: '/ledgers/$ledgerId/reminders', params: { ledgerId: home.ledgerId } }),
    } satisfies BillsRowHandlers);

    // Undo is pending until the restore and the refetch it starts have landed: a second press
    // sends nothing (ADR-0023 §L), and a refusal is shown (useUnskipOccurrence).
    const { unskip, conflict } = useUnskipOccurrence(home.ledgerId);

    // A skip that lands replaces Post or skip… with Undo, and an undo that
    // lands puts Post or skip… back (or "auto-posts", and then the row's
    // kebab is next): focus goes to the control that takes the place of the
    // one that held it (ADR-0023 §L).
    const actEl = useRef<HTMLElement | null>(null);
    const undoEl = useRef<HTMLElement | null>(null);
    const menuEl = useRef<HTMLElement | null>(null);
    const fromAct = useFocusHandOff(() => undoEl.current ?? menuEl.current);
    const fromUndo = useFocusHandOff(() => actEl.current ?? menuEl.current);
    const actRefs = useCallback((el: HTMLElement | null) => {
        actEl.current = el;
        actRef(el);
        fromAct(el);
    }, [actRef, fromAct]);
    const undoRefs = useCallback((el: HTMLElement | null) => {
        undoEl.current = el;
        fromUndo(el);
    }, [fromUndo]);
    const menuRefs = useCallback((el: HTMLElement | null) => {
        menuEl.current = el;
        menuRef(el);
    }, [menuRef]);

    return (
        <li
            className={cn(ROW, auto && 'text-text-subtle')}
            onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY }); }}
        >
            <span className="w-fixed-48px shrink-0 font-mono text-xs tabular-nums text-text-subtle">{formatLedgerDateCompact(occ.date)}</span>
            <span className={ROW_PAYEE} title={name}>{name}</span>
            <span aria-hidden className={ROW_BREAK} />
            <span aria-hidden className={ROW_INDENT} />
            <span className={ROW_ACCOUNT} title={occ.sourceAccountName ?? undefined}>
                {occ.sourceAccountName ?? '—'}
            </span>
            <span className={cn(ROW_AMOUNT, 'font-mono tabular-nums', auto ? 'text-text-subtle' : 'text-text-muted')}>
                {estimate !== null ? <span title={estimate}>≈ </span> : null}
                <Money amount={occ.amount} currency={currency} tone="muted" className={cn('font-normal', auto && 'text-text-subtle')} />
            </span>
            {occ.kind === 'scheduled' ? (
                <span className={cn(ROW_ACTIONS, 'text-xs text-text-muted')}>
                    Posted
                    {occ.headerId && occ.sourceAccountId ? (
                        <>
                            {' · '}
                            <Link
                                to="/ledgers/$ledgerId/accounts/$accountId"
                                params={{ ledgerId: home.ledgerId, accountId: occ.sourceAccountId }}
                                search={{ focus: occ.headerId }}
                                className="font-medium text-accent hover:underline"
                            >
                                View in register →
                            </Link>
                        </>
                    ) : null}
                </span>
            ) : occ.kind === 'skipped' ? (
                <span className={cn(ROW_ACTIONS, 'text-xs text-text-muted')}>
                    Skipped
                    {home.canEdit ? (
                        <>
                            {' · '}
                            <Button ref={undoRefs} variant="link" size="xs" pending={unskip.isPending} onClick={() => unskip.mutate(occ)}>Undo</Button>
                            {unskip.isError ? (
                                <span role="alert" className="ml-2 text-state-danger">Could not restore that occurrence.</span>
                            ) : null}
                        </>
                    ) : null}
                </span>
            ) : auto ? (
                <span className={cn(ROW_ACTIONS, 'text-xs')}>auto-posts</span>
            ) : home.canEdit ? (
                <Button ref={actRefs} variant="link" size="xs" className={cn(ROW_ACTIONS, ROW_ACTION)} onClick={() => onAct(occ)}>Post or skip…</Button>
            ) : null}
            <span className={ROW_MENU}><RowActionsButton ref={menuRefs} label={`Actions for ${name}`} onOpen={setMenu} /></span>
            {menu ? <ContextMenu anchor={menu} items={items} onClose={() => setMenu(null)} /> : null}
            {conflict.dialog}
        </li>
    );
}
