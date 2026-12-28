import { useCallback, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';

import { useFocusHandOff, useRowRemovalFocus } from '@/components/ui/rowRemovalFocus';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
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
import { WidgetError } from '../WidgetPanel';
import { KebabSheet, PhoneWidgetPanel } from './PhoneWidgetPanel';
import { PHONE_TEXT_LINK, PhoneTextButton } from './phoneParts';

// A row is two lines at every phone width (ADR-0134 C15): the date, payee and amount, then the account
// under the payee with the row's action and its kebab. Each line is at least as tall as its
// controls, which are 44px: 36 and 44, so a row is 80px.
const ROW = 'px-4 text-sm';
const LINE_ONE = 'flex min-h-control-36px items-center gap-x-3';
const LINE_TWO = 'flex min-h-control-44px items-center gap-x-3';
const DATE = 'w-fixed-48px shrink-0 font-mono text-xs tabular-nums text-text-subtle';
const INDENT = 'w-fixed-48px shrink-0';
// The kebab's 44px box holds a 14px glyph, so its empty right side sits in the row's 16px padding:
// the dots land at the row's edge and the text before it gets the width back.
const KEBAB_INSET = '-mr-3';

/**
 * Bills & income on a phone: the desktop widget's groups, rows and words (billsModel), each row in
 * the two-line form with muted amounts (≈ for an estimate), an overdue row on the warning fill and
 * bar, a 44px trailing text button and a 44px kebab that opens an actions sheet with the desktop
 * menu's conditional items. Post or skip… and Edit series… open the same dialogs the desktop
 * does (which draw as sheets on a phone); nothing changes in one tap.
 */
export function PhoneBillsWidget() {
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
    // The head wraps before the horizon phrase, never inside it.
    const title = <>Bills &amp; income <span className="font-normal text-text-muted">· <span className="whitespace-nowrap">overdue + {horizon} days</span></span></>;

    if (agenda.isError || reminders.isError) {
        return (
            <PhoneWidgetPanel title={title} link={link}>
                <WidgetError
                    what="bills"
                    error={agenda.error ?? reminders.error}
                    onRetry={() => { void agenda.refetch(); void reminders.refetch(); }}
                />
            </PhoneWidgetPanel>
        );
    }
    if (agenda.isPending || reminders.isPending || schedules.isPending) {
        return <PhoneWidgetPanel title={title} link={link}><SkeletonRows rows={rowLimit} label="Loading bills" /></PhoneWidgetPanel>;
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
        <PhoneWidgetPanel title={title} link={link}>
            {total === 0 ? (
                <EmptyBills reminders={reminders.data} last={last} />
            ) : (
                <div>
                    <BillsGroups shown={shown} amountOf={amountOf} reminders={reminders.data} onAct={setActing} onEdit={setEditing} />
                    {hidden > 0 ? (
                        <p className="flex flex-wrap items-center gap-x-1 border-t border-border/60 px-4 text-xs text-text-muted">
                            +{hidden} more ·
                            <Link to="/ledgers/$ledgerId/reminders" params={{ ledgerId: home.ledgerId }} className={PHONE_TEXT_LINK}>
                                Reminders →
                            </Link>
                        </p>
                    ) : null}
                </div>
            )}
            {!home.canEdit ? (
                <p className={cn('border-t border-border/60 px-4 py-2 text-text-muted', PHONE_FIELD_TEXT.note)}>
                    View only: an owner or editor posts reminders.
                </p>
            ) : null}
            {acting ? (
                <ReminderOccurrenceModal ledgerId={home.ledgerId} occ={acting} onClose={() => setActing(null)} onActed={() => setActing(null)} />
            ) : null}
            {editing ? (
                <ReminderEditorDialog ledgerId={home.ledgerId} reminderId={editing} onClose={() => setEditing(null)} onSaved={() => setEditing(null)} />
            ) : null}
        </PhoneWidgetPanel>
    );
}

/**
 * The groups of rows. A row posted or skipped leaves its group, and its trailing button and kebab
 * with it: focus goes to the same control on the next row, else the previous row, else the widget's
 * panel, as the desktop's does (ADR-0023 §L).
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
    actRef: (el: HTMLElement | null) => void;
    menuRef: (el: HTMLElement | null) => void;
}) {
    const home = useHome();
    const navigate = useNavigate();
    const { name, earliest, currency, estimate, since } = overdueRowFacts(series, reminders);
    const items = overdueRowItems(series, reminders, {
        canEdit: home.canEdit, onAct, onEdit,
        onOpenReminders: () => void navigate({ to: '/ledgers/$ledgerId/reminders', params: { ledgerId: home.ledgerId } }),
    } satisfies BillsRowHandlers);
    return (
        <li className={cn(ROW, 'bg-state-warning-soft/40 shadow-[inset_3px_0_0_var(--color-state-warning)]')}>
            <div className={LINE_ONE}>
                <span className={DATE}>{earliest ? formatLedgerDateCompact(earliest.date) : formatLedgerDateCompact(since!)}</span>
                <span className="min-w-0 flex-1 truncate" title={name}>
                    {name}
                    <span className="text-text-muted">
                        {' · '}
                        {since ? <>overdue since {formatLedgerDateCompact(since)}</> : <span className="text-state-warning">{series.count} overdue</span>}
                    </span>
                </span>
                <span className="font-mono tabular-nums text-text-muted">
                    {estimate !== null ? <span title={estimate}>≈ </span> : null}
                    <Money amount={amount} currency={currency} tone="muted" className="font-normal" />
                </span>
            </div>
            <div className={LINE_TWO}>
                <span aria-hidden className={INDENT} />
                <span className="min-w-0 flex-1 truncate text-xs text-text-muted" title={earliest?.sourceAccountName ?? undefined}>
                    {earliest?.sourceAccountName ?? '—'}
                </span>
                {home.canEdit && earliest ? (
                    <PhoneTextButton ref={actRef} onClick={() => onAct(earliest)}>Post or skip…</PhoneTextButton>
                ) : null}
                <KebabSheet ref={menuRef} label={`Actions for ${name}`} title={name} items={items} className={KEBAB_INSET} />
            </div>
        </li>
    );
}

function OccurrenceRow({ occ, auto, onAct, onEdit, actRef, menuRef }: {
    occ: UpcomingOccurrence;
    auto: boolean;
    onAct: (occ: UpcomingOccurrence) => void;
    onEdit: (reminderId: string) => void;
    actRef: (el: HTMLElement | null) => void;
    menuRef: (el: HTMLElement | null) => void;
}) {
    const home = useHome();
    const navigate = useNavigate();
    const { name, currency, estimate, manual } = occurrenceRowFacts(occ, auto);
    const items = occurrenceRowItems(occ, manual, {
        canEdit: home.canEdit, onAct, onEdit,
        onOpenReminders: () => void navigate({ to: '/ledgers/$ledgerId/reminders', params: { ledgerId: home.ledgerId } }),
    } satisfies BillsRowHandlers);

    // Undo is pending until the restore and the refetch it starts have landed: a second press
    // sends nothing (ADR-0023 §L), and a refusal is shown (useUnskipOccurrence).
    const { unskip, conflict } = useUnskipOccurrence(home.ledgerId, {}, 'sheet');

    // A skip that lands replaces Post or skip… with Undo, and an undo that lands puts it back
    // (or "auto-posts", and then the row's kebab is next): focus goes to the control that takes
    // the place of the one that held it (ADR-0023 §L).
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
        <li className={cn(ROW, auto && 'text-text-subtle')}>
            <div className={LINE_ONE}>
                <span className={DATE}>{formatLedgerDateCompact(occ.date)}</span>
                <span className="min-w-0 flex-1 truncate" title={name}>{name}</span>
                <span className={cn('font-mono tabular-nums', auto ? 'text-text-subtle' : 'text-text-muted')}>
                    {estimate !== null ? <span title={estimate}>≈ </span> : null}
                    <Money amount={occ.amount} currency={currency} tone="muted" className={cn('font-normal', auto && 'text-text-subtle')} />
                </span>
            </div>
            <div className={LINE_TWO}>
                <span aria-hidden className={INDENT} />
                <span className="min-w-0 flex-1 truncate text-xs text-text-muted" title={occ.sourceAccountName ?? undefined}>
                    {occ.sourceAccountName ?? '—'}
                </span>
                {occ.kind === 'scheduled' ? (
                    <span className="flex items-center text-xs text-text-muted">
                        Posted
                        {occ.headerId && occ.sourceAccountId ? (
                            <>
                                {' · '}
                                <Link
                                    to="/ledgers/$ledgerId/accounts/$accountId"
                                    params={{ ledgerId: home.ledgerId, accountId: occ.sourceAccountId }}
                                    search={{ focus: occ.headerId }}
                                    className={PHONE_TEXT_LINK}
                                >
                                    View in register →
                                </Link>
                            </>
                        ) : null}
                    </span>
                ) : occ.kind === 'skipped' ? (
                    <span className="flex items-center text-xs text-text-muted">
                        Skipped
                        {home.canEdit ? (
                            <>
                                {' · '}
                                {/* Start-aligned, so the box's spare width falls after the word, before the
                                    kebab, not between "·" and the word. */}
                                <PhoneTextButton ref={undoRefs} className="justify-start" pending={unskip.isPending} onClick={() => unskip.mutate(occ)}>Undo</PhoneTextButton>
                            </>
                        ) : null}
                    </span>
                ) : auto ? (
                    <span className="text-xs">auto-posts</span>
                ) : home.canEdit ? (
                    <PhoneTextButton ref={actRefs} onClick={() => onAct(occ)}>Post or skip…</PhoneTextButton>
                ) : null}
                <KebabSheet ref={menuRefs} label={`Actions for ${name}`} title={name} items={items} className={KEBAB_INSET} />
            </div>
            {unskip.isError ? (
                <p role="alert" className={cn('pb-2 text-state-danger', PHONE_FIELD_TEXT.note)}>Could not restore that occurrence.</p>
            ) : null}
            {conflict.dialog}
        </li>
    );
}
