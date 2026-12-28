import { useEffect, useId, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation, useNavigate, useParams } from '@tanstack/react-router';
import { ChevronDown, ChevronRight, Cog, LogOut, RefreshCw, ShieldCheck } from 'lucide-react';

import { AttentionDot } from '@/components/AttentionDot';
import { DESTINATIONS, isActiveDestination, systemGearLabel } from '@/components/railDestinations';
import { useEffectiveLedger } from '@/components/useEffectiveLedger';
import { useSignOut } from '@/components/useSignOut';
import { useSyncAllConnections } from '@/components/useSyncAllConnections';
import { usePendingButtonProps } from '@/components/ui/pending';
import { PendingLabel } from '@/components/ui/PendingLabel';
import {
    fetchAccountBalances,
    fetchAccountFolders,
    fetchAccounts,
    fetchFeedConnections,
    fetchReportPins,
} from '@/lib/api';
import { buildSections, type TreeNode } from '@/lib/accountTree';
import { cn } from '@/lib/cn';
import { errorMessage } from '@/lib/errorMessage';
import { formatCurrency } from '@/lib/money';
import { writeLastLedgerId } from '@/lib/lastLedger';
import { useLedgerAttention } from '@/lib/useLedgerAttention';
import { useLedgerRole } from '@/lib/useLedgerRole';
import { usePersistedDisclosure } from '@/lib/usePersistedDisclosure';
import { useSystemAttention } from '@/lib/useSystemAttention';
import type { AccountBalance, AccountFolder, AccountSummary } from '@/lib/types';

import { PhoneSheet } from '../register/investment/phone/PhoneSheet';
import { MENU_MARK_CLASS, PickedMark } from '../register/shell/registerCues';
import { DesktopOnlyNote } from './DesktopOnlyNote';
import { leaveSheetsThen, useLeaveSheets } from './GoToLeave';
import { GO_TO_ENTRIES, goToEntryKey, pinnedLinks, type GoToEntry, type PinnedLink } from './goToEntries';

// The phone's "Go to" sheet (ADR-0134 D3): the rail, as a sheet, for the
// pages that hide the rail. Its entries are GO_TO_ENTRIES, in the rail's order, with the
// rail's icons and words; each draws itself and asks for its own data, so the sheet costs
// nothing until it is opened (GoToMenu mounts it on a tap).

/** A 52px row of the sheet's list: a hairline below, and the accent bar down its left edge when it is the current one. */
const ROW_CLASS = 'flex min-h-fixed-52px w-full items-center gap-3 border-b border-border/50 border-l-[3px] px-4 py-1.5 text-left text-base text-text';
const BAR_CURRENT = 'border-l-accent';
const BAR_OTHER = 'border-l-transparent';
/** The disclosure's 44px target, on the Reports row's right edge. */
const DISCLOSURE_CLASS = 'absolute inset-y-0 right-1 my-auto flex size-control-44px items-center justify-center rounded text-text-subtle hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';
const CAPTION_CLASS = 'text-[0.6875rem] font-semibold uppercase tracking-wider text-text-subtle';
const NOTE_CLASS = 'text-[0.8125rem]';

export function GoToSheet({ onClose }: { onClose: () => void }) {
    const { pathname } = useLocation();
    const { accountId } = useParams({ strict: false }) as { accountId?: string };
    const { ledgerId, ledgersQuery } = useEffectiveLedger();
    const { ledger, canEdit } = useLedgerRole(ledgerId);

    // The sheet is closed by whatever moves the page: a route change that keeps this
    // component mounted (another ledger's Overview is the same route) would leave it open.
    const openedAt = useRef(pathname);
    useEffect(() => {
        if (pathname !== openedAt.current) onClose();
    }, [pathname, onClose]);

    // The pinned reports' disclosure is the rail's own flag, so both agree on it.
    const [reportsOpen, toggleReportsOpen] = usePersistedDisclosure('coffer.sidebar.reportsOpen', false);
    const pins = useQuery({
        queryKey: ['report-pins', ledgerId],
        queryFn: () => fetchReportPins(ledgerId!),
        enabled: ledgerId !== undefined,
    });
    const hasPins = (pins.data ?? []).length > 0;

    const [picking, setPicking] = useState(false);
    const leave = useLeaveSheets();
    const ctx = { ledgerId, pathname, accountId, canEdit, onClose, leave };

    return (
        <>
            <PhoneSheet title="Go to" picker onClose={onClose}>
                <ul>
                    {GO_TO_ENTRIES.map((entry) => {
                        // The rail draws nothing of a ledger's own without one (a fresh install).
                        if (ledgerId === undefined && ownsALedger(entry)) return null;
                        return (
                            <li key={goToEntryKey(entry)} className={cn(entry.kind === 'system' && 'border-t border-border-strong')}>
                                <Entry
                                    entry={entry}
                                    ctx={ctx}
                                    ledgerName={ledger?.name}
                                    onPickLedger={() => setPicking(true)}
                                    reportsOpen={reportsOpen}
                                    hasPins={hasPins}
                                    onToggleReports={toggleReportsOpen}
                                />
                            </li>
                        );
                    })}
                </ul>
            </PhoneSheet>
            {picking ? (
                <LedgerListSheet
                    ledgers={ledgersQuery.data ?? []}
                    failed={ledgersQuery.isError}
                    currentId={ledgerId}
                    leave={leave}
                    onClose={() => setPicking(false)}
                />
            ) : null}
        </>
    );
}

/** What a draw needs from the sheet. */
interface Ctx {
    ledgerId: string | undefined;
    pathname: string;
    accountId: string | undefined;
    canEdit: boolean;
    onClose: () => void;
    /** A link's click, when it leaves the sheet for another page (GoToLeave). */
    leave: (event: MouseEvent<HTMLElement>) => void;
}

/** Entries that belong to the ledger in view. The picker stays: with no ledger it is the way in (Manage ledgers…). */
function ownsALedger(entry: GoToEntry): boolean {
    return entry.kind === 'sync-all' || entry.kind === 'destination'
        || entry.kind === 'pinned-reports' || entry.kind === 'accounts';
}

function Entry({
    entry, ctx, ledgerName, onPickLedger, reportsOpen, hasPins, onToggleReports,
}: {
    entry: GoToEntry;
    ctx: Ctx;
    ledgerName: string | undefined;
    onPickLedger: () => void;
    reportsOpen: boolean;
    hasPins: boolean;
    onToggleReports: () => void;
}) {
    switch (entry.kind) {
        case 'ledger':
            return <LedgerPicker hasLedger={ctx.ledgerId !== undefined} name={ledgerName} onOpen={onPickLedger} />;
        case 'sync-all':
            return <SyncAllRow ledgerId={ctx.ledgerId!} canEdit={ctx.canEdit} />;
        case 'destination':
            return (
                <DestinationRow
                    destination={entry.destination}
                    ctx={ctx}
                    disclosure={entry.destination.suffix === '/reports' && hasPins
                        ? { open: reportsOpen, toggle: onToggleReports }
                        : undefined}
                />
            );
        case 'pinned-reports':
            return reportsOpen ? <PinnedReports ledgerId={ctx.ledgerId!} leave={ctx.leave} /> : null;
        case 'accounts':
            return <AccountSections ctx={ctx} />;
        case 'system':
            return <SystemRow ctx={ctx} />;
        case 'account-security':
            return (
                <Link
                    to="/account/security"
                    className={cn(ROW_CLASS, BAR_OTHER)}
                    onClick={currentPageClick(ctx, ctx.pathname === '/account/security')}
                >
                    <ShieldCheck className="size-icon-lg flex-none text-text-muted" aria-hidden />
                    <span className="min-w-0 flex-1">Account security</span>
                </Link>
            );
        case 'sign-out':
            return <SignOutRow />;
    }
}

/**
 * A link to the page the reader is already on closes the sheet and goes nowhere: the router
 * would not leave the page, and the sheet would stay over it. Any other link leaves through
 * `ctx.leave`, which gives the sheet's history entry back first.
 */
function currentPageClick(ctx: Ctx, current: boolean) {
    return (event: MouseEvent<HTMLElement>) => {
        if (!current) {
            ctx.leave(event);
            return;
        }
        event.preventDefault();
        ctx.onClose();
    };
}

/** The ledger caption and its 48px picker row: the current ledger's name and a chevron; a tap lists the ledgers. */
function LedgerPicker({ hasLedger, name, onOpen }: { hasLedger: boolean; name: string | undefined; onOpen: () => void }) {
    const captionId = useId();
    const valueId = useId();
    return (
        <div className="border-b border-border px-4 pb-3 pt-3">
            <div id={captionId} className={cn(CAPTION_CLASS, 'mb-1.5')}>Ledger</div>
            <button
                type="button"
                aria-haspopup="dialog"
                aria-labelledby={`${captionId} ${valueId}`}
                onClick={onOpen}
                className="flex h-control-48px w-full items-center gap-2.5 rounded border border-border bg-surface px-3 text-left text-base text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
                <span aria-hidden className={cn('size-dot-sm flex-none rounded-sm', hasLedger ? 'bg-accent' : 'bg-text-subtle/40')} />
                <span id={valueId} className="min-w-0 flex-1 truncate">
                    {hasLedger ? (name ?? 'Ledger') : 'Manage ledgers'}
                </span>
                <ChevronDown className="size-icon-lg flex-none text-text-subtle" aria-hidden />
            </button>
        </div>
    );
}

/** Sync all, as the rail's refresh button beside the picker: the ledger-wide pull, offered where the ledger has bank connections and the reader may sync. */
function SyncAllRow({ ledgerId, canEdit }: { ledgerId: string; canEdit: boolean }) {
    const pendingProps = usePendingButtonProps();
    const connections = useQuery({
        queryKey: ['feed-connections', ledgerId],
        queryFn: () => fetchFeedConnections(ledgerId),
    });
    // The rail's own mutation and refresh set (one hook), so the two cannot drift.
    const sync = useSyncAllConnections(ledgerId);
    if (!canEdit || (connections.data?.length ?? 0) === 0) return null;
    return (
        <div>
            <button
                type="button"
                {...pendingProps(sync.isPending, () => sync.mutate())}
                className={cn(ROW_CLASS, BAR_OTHER, 'group aria-disabled:opacity-50')}
            >
                {/* Spins while the press holds the button (aria-busy), read from the markup, not from the request. */}
                <RefreshCw className="size-icon-lg flex-none text-text-muted group-aria-busy:animate-spin" aria-hidden />
                <span className="min-w-0 flex-1">
                    <PendingLabel
                        pending={sync.isPending}
                        label="Sync all bank connections"
                        pendingLabel="Syncing all connections…"
                    />
                </span>
            </button>
            {sync.isError ? (
                <p role="alert" className={cn(NOTE_CLASS, 'border-b border-border/50 px-4 py-2 text-state-danger')}>
                    {errorMessage(sync.error, 'Could not sync the connections.')}
                </p>
            ) : null}
        </div>
    );
}

/**
 * One destination: its icon and word, the current one marked as the rail marks it (the
 * accent bar and a bold word, and `aria-current`), and Settings with the dot the rail
 * carries for what this ledger has been told. Reports carries the pinned reports'
 * disclosure when there are pins.
 */
function DestinationRow({
    destination, ctx, disclosure,
}: {
    destination: (typeof DESTINATIONS)[number];
    ctx: Ctx;
    disclosure: { open: boolean; toggle: () => void } | undefined;
}) {
    const ledgerId = ctx.ledgerId!;
    const active = isActiveDestination(destination, ledgerId, ctx.pathname);
    const Icon = destination.icon;
    return (
        <div className="relative">
            <Link
                to={destination.to}
                params={{ ledgerId }}
                activeOptions={{ exact: true }}
                aria-current={active ? 'page' : undefined}
                className={cn(ROW_CLASS, active ? BAR_CURRENT : BAR_OTHER, active && 'font-semibold', disclosure && 'pr-12')}
                onClick={currentPageClick(ctx, active)}
            >
                <Icon className={cn('size-icon-lg flex-none', active ? 'text-accent' : 'text-text-muted')} aria-hidden />
                <span className="min-w-0 flex-1">{destination.label}</span>
                {destination.suffix === '/settings' ? <SettingsDot ledgerId={ledgerId} /> : null}
            </Link>
            {/* Beside the link, never inside it: a button nested in an anchor is invalid, and a press on it would also navigate. */}
            {disclosure ? (
                <button
                    type="button"
                    aria-expanded={disclosure.open}
                    aria-label={disclosure.open ? 'Hide pinned reports' : 'Show pinned reports'}
                    onClick={disclosure.toggle}
                    className={DISCLOSURE_CLASS}
                >
                    {disclosure.open
                        ? <ChevronDown aria-hidden className="size-icon-lg" />
                        : <ChevronRight aria-hidden className="size-icon-lg" />}
                </button>
            ) : null}
        </div>
    );
}

/** Only Settings carries it: everything this ledger has been told is reachable from there. */
function SettingsDot({ ledgerId }: { ledgerId: string }) {
    const attention = useLedgerAttention();
    return (
        <AttentionDot
            severity={attention.severityFor(ledgerId)}
            count={attention.countFor(ledgerId)}
            context="This ledger"
        />
    );
}

/**
 * The pinned reports beneath Reports: pinned catalog reports first, as destinations, then
 * the reader's saved ones under a "Saved" label. Each is a 44px link that opens the report
 * whole (its question goes into the URL, as the Reports landing does it).
 */
function PinnedReports({ ledgerId, leave }: { ledgerId: string; leave: Ctx['leave'] }) {
    const pins = useQuery({
        queryKey: ['report-pins', ledgerId],
        queryFn: () => fetchReportPins(ledgerId),
    });
    const { canned, saved } = pinnedLinks(pins.data ?? []);
    if (canned.length === 0 && saved.length === 0) return null;
    return (
        <div>
            {canned.length > 0 ? (
                <ul aria-label="Pinned reports">
                    {canned.map((row) => <PinnedRow key={row.key} ledgerId={ledgerId} row={row} indent="pl-10" leave={leave} />)}
                </ul>
            ) : null}
            {saved.length > 0 ? (
                <>
                    <p className={cn(CAPTION_CLASS, 'pb-1 pl-10 pr-4 pt-3')}>Saved</p>
                    <ul aria-label="Pinned saved reports">
                        {saved.map((row) => <PinnedRow key={row.key} ledgerId={ledgerId} row={row} indent="pl-10" leave={leave} />)}
                    </ul>
                </>
            ) : null}
        </div>
    );
}

function PinnedRow({
    ledgerId, row, indent, leave,
}: { ledgerId: string; row: PinnedLink; indent: string; leave: Ctx['leave'] }) {
    return (
        <li>
            <Link
                to="/ledgers/$ledgerId/reports/view"
                params={{ ledgerId }}
                onClick={leave}
                search={row.savedId === undefined ? { ...row.spec } : { ...row.spec, saved: row.savedId, name: row.label }}
                className={cn(
                    'flex min-h-control-44px w-full items-center border-b border-border/50 border-l-[3px] border-l-transparent py-1.5 pr-4 text-left text-base text-text-muted',
                    indent,
                )}
            >
                <span className="min-w-0 flex-1 truncate">{row.label}</span>
            </Link>
        </li>
    );
}

/**
 * The account list as the rail groups it: one section per account type, folders as labels
 * above the accounts they hold, each account a 44px row with its balance. Inactive
 * accounts stay out (the rail's default view); the type totals stay out too, which the
 * server would have to be asked for.
 */
function AccountSections({ ctx }: { ctx: Ctx }) {
    const ledgerId = ctx.ledgerId!;
    // The rail's own reads and keys, so the two share one cache.
    const accountsQuery = useQuery({
        queryKey: ['accounts', ledgerId, { includeInactive: true }],
        queryFn: () => fetchAccounts(ledgerId, { includeInactive: true }),
    });
    const balancesQuery = useQuery({
        queryKey: ['accounts', ledgerId, 'balances'],
        queryFn: () => fetchAccountBalances(ledgerId),
    });
    const foldersQuery = useQuery({
        queryKey: ['account-folders', ledgerId],
        queryFn: () => fetchAccountFolders(ledgerId),
    });
    const sections = useMemo(() => {
        const accounts: readonly AccountSummary[] = accountsQuery.data ?? [];
        const folders: readonly AccountFolder[] = foldersQuery.data ?? [];
        const balances: ReadonlyMap<string, AccountBalance> = new Map(
            (balancesQuery.data ?? []).map((b) => [b.accountId, b]),
        );
        return buildSections(accounts, folders, balances, undefined, false);
    }, [accountsQuery.data, foldersQuery.data, balancesQuery.data]);

    if (sections.length === 0) return null;
    return (
        <div className="border-t border-border-strong">
            {sections.map((section) => {
                const SectionIcon = section.icon;
                return (
                    <section key={section.accountType} aria-label={section.label}>
                        <h3 className={cn(CAPTION_CLASS, 'flex items-center gap-2 px-4 pb-1 pt-3')}>
                            <SectionIcon className="size-icon-md flex-none" aria-hidden />
                            {section.label}
                        </h3>
                        <ul>{section.children.map((node) => <AccountNodeRows key={nodeKey(node)} node={node} ctx={ctx} />)}</ul>
                    </section>
                );
            })}
            {/* Folders are made and changed on the desktop layout (ADR-0135 D6): an owner or editor, the
                readers who could change one, is told so under the list; a viewer changes none. */}
            {ctx.canEdit ? (
                <div className="border-t border-border/50 px-4 py-3">
                    <DesktopOnlyNote sentence="Manage folders on the desktop layout." />
                </div>
            ) : null}
        </div>
    );
}

const nodeKey = (node: TreeNode) => (node.kind === 'folder' ? `folder:${node.folder.id}` : `account:${node.account.id}`);

/** Indent by depth on the sheet's own steps; deeper than the third level shares it. */
const DEPTH_INDENT = ['pl-4', 'pl-8', 'pl-12'] as const;
const indentFor = (depth: number) => DEPTH_INDENT[Math.min(depth, DEPTH_INDENT.length - 1)];

function AccountNodeRows({ node, ctx }: { node: TreeNode; ctx: Ctx }) {
    if (node.kind === 'folder') {
        return (
            <>
                <li className={cn('truncate pb-1 pr-4 pt-2 text-[0.8125rem] font-medium text-text-muted', indentFor(node.depth))}>
                    {node.folder.name}
                </li>
                {node.children.map((child) => <AccountNodeRows key={nodeKey(child)} node={child} ctx={ctx} />)}
            </>
        );
    }
    const { account, balance } = node;
    const active = account.id === ctx.accountId;
    const reviewLabel = `${account.needsReviewCount} to review`;
    return (
        <li>
            <Link
                to="/ledgers/$ledgerId/accounts/$accountId"
                params={{ ledgerId: ctx.ledgerId!, accountId: account.id }}
                aria-current={active ? 'page' : undefined}
                className={cn(
                    'flex min-h-control-44px w-full items-center gap-2.5 border-b border-border/50 border-l-[3px] py-1.5 pr-4 text-left text-base text-text',
                    active ? cn(BAR_CURRENT, 'font-semibold') : BAR_OTHER,
                    indentFor(node.depth),
                )}
                onClick={currentPageClick(ctx, active)}
            >
                {/* The rail's review mark: the dot's colour says there is something to review, so a row has one dot. */}
                <span
                    aria-hidden
                    className={cn('flex-none rounded-full', account.needsReviewCount > 0 ? 'size-dot-sm bg-accent' : 'size-dot-xs bg-text-subtle')}
                />
                {account.countsInNetWorth === false ? (
                    // Left out of net worth (ADR-0118): the rail's note under the name, in the rail's words,
                    // never cut short (it wraps rather than truncates).
                    <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate">{account.name}</span>
                        <span className={cn(NOTE_CLASS, 'break-words leading-[1.3] text-text-subtle')}>Not in net worth</span>
                    </span>
                ) : (
                    <span className="min-w-0 flex-1 truncate">{account.name}</span>
                )}
                {account.needsReviewCount > 0 ? <span className="sr-only">{reviewLabel}</span> : null}
                {balance !== undefined ? (
                    // As the rail and the dashboard print one: a liability negative, no colour.
                    <span className="flex-none font-mono text-[0.8125rem] tabular-nums text-text-muted">
                        {formatCurrency(balance.balance, balance.currencyCode)}
                    </span>
                ) : null}
            </Link>
        </li>
    );
}

/** The System gear's entry: the install's settings, with the dot the gear carries (its sentence is the row's own name). */
function SystemRow({ ctx }: { ctx: Ctx }) {
    const systemAttention = useSystemAttention();
    const label = systemGearLabel(systemAttention.gearSentence);
    return (
        <Link
            to="/system"
            aria-label={label}
            className={cn(ROW_CLASS, BAR_OTHER)}
            onClick={currentPageClick(ctx, ctx.pathname === '/system')}
        >
            <Cog className="size-icon-lg flex-none text-text-muted" aria-hidden />
            <span className="min-w-0 flex-1">System settings</span>
            {/* The sentence is the link's name, so the dot is not read a second time. */}
            <span aria-hidden>
                <AttentionDot severity={systemAttention.gear} context="System settings" sentence={label} />
            </span>
        </Link>
    );
}

/** Sign out: ends the session and forgets what the browser held for it (useSignOut), as the rail's footer button does. */
function SignOutRow(): ReactNode {
    const signOut = useSignOut();
    const pendingProps = usePendingButtonProps();
    return (
        <button
            type="button"
            {...pendingProps(signOut.isPending, () => signOut.mutate())}
            className={cn(ROW_CLASS, BAR_OTHER, 'aria-disabled:opacity-50')}
        >
            <LogOut className="size-icon-lg flex-none text-text-muted" aria-hidden />
            <span className="min-w-0 flex-1">Sign out</span>
        </button>
    );
}

/**
 * The ledger list the picker row opens: every ledger the reader can see, the current one
 * checked, then "Manage ledgers…" (the surface that creates, imports and opens ledgers, as
 * the rail's dropdown ends). Choosing another ledger opens its Overview, as the rail does.
 */
function LedgerListSheet({
    ledgers, failed, currentId, leave, onClose,
}: {
    ledgers: readonly { id: string; name: string }[];
    failed: boolean;
    currentId: string | undefined;
    leave: Ctx['leave'];
    onClose: () => void;
}) {
    const navigate = useNavigate();
    return (
        <PhoneSheet title="Ledger" onClose={onClose} picker>
            {failed ? (
                <p role="alert" className={cn(NOTE_CLASS, 'border-b border-border/50 px-4 py-3 text-state-danger')}>
                    Could not load your ledgers.
                </p>
            ) : null}
            <div role="radiogroup" aria-label="Ledger">
                {ledgers.map((l) => {
                    const selected = l.id === currentId;
                    return (
                        <button
                            key={l.id}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            onClick={() => {
                                if (selected) {
                                    onClose();
                                    return;
                                }
                                // Remembered here as well as by the page that opens: with the rail hidden, the
                                // sheet is where the reader chose it.
                                writeLastLedgerId(l.id);
                                // After the sheets' history entries are given back (GoToLeave).
                                leaveSheetsThen(() => {
                                    void navigate({ to: '/ledgers/$ledgerId', params: { ledgerId: l.id } });
                                });
                            }}
                            className={cn(
                                'flex min-h-fixed-52px w-full items-center gap-3 border-b border-border/50 px-4 py-1.5 text-left text-base',
                                selected ? 'font-medium text-accent' : 'text-text',
                            )}
                        >
                            <span className="min-w-0 flex-1 truncate">{l.name}</span>
                            <span className={cn('flex size-icon-lg flex-none items-center justify-center', MENU_MARK_CLASS)}>
                                {selected ? <PickedMark /> : null}
                            </span>
                        </button>
                    );
                })}
            </div>
            <Link
                to="/"
                onClick={leave}
                className="flex min-h-fixed-52px w-full items-center border-t border-border-strong px-4 py-1.5 text-left text-base text-text"
            >
                Manage ledgers…
            </Link>
        </PhoneSheet>
    );
}
