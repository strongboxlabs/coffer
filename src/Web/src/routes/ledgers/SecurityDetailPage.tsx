import { useMemo, useRef, useState, type ReactNode } from 'react';
import {
    useQuery,
    useQueryClient,
    useInfiniteQuery,
} from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';

import {
    fetchSecurity,
    fetchSecurityPrices,
    fetchSecurityTransactions,
    fetchVisibleLedgers,
} from '@/lib/api';
import type {
    SecurityComponent,
    SecurityDetail,
    SecurityPriceRow,
} from '@/lib/types';
import { Breadcrumb } from '@/components/ui/Breadcrumb';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useLedgerRole } from '@/lib/useLedgerRole';
import { Modal } from '@/components/ui/Modal';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { PendingLabel } from '@/components/ui/PendingLabel';
import { useRowRemovalFocus } from '@/components/ui/rowRemovalFocus';
import { SecurityFormFields } from './components/SecurityForm';
import { ViewTab } from '@/components/ui/ViewTab';
import { useLoadAllPages } from '@/lib/useLoadAllPages';
import { Panel, PanelBody } from '@/components/ui/Panel';
import {
    MainArea,
    MainPane,
    TopBar,
} from '@/components/ui/SidebarLayout';
import { formatLedgerDate as formatDate } from '@/lib/dates';
import { errorMessage } from '@/lib/errorMessage';
import { FigureText } from './security/FigureText';
import { SecurityHoldingsTab } from './security/SecurityHoldingsTab';
import { SecurityPricesTab } from './security/SecurityPricesTab';
import { SecurityTransactionsTab } from './security/SecurityTransactionsTab';
import {
    EQUITY_SIZES, EQUITY_STYLES, FI_CREDITS, FI_DURATIONS, REGIONS, SLEEVE_CLASSES, TAX_CHARACTERS, VEHICLE_TYPES,
    newSleeve, sleevesTotal, sleevesTotalIsWhole, sleevesTotalText,
} from './security/securityClassification';
import { securityHeroFigures, type SecurityHeroFigures } from './security/securityFigures';
import { useEditSecurity } from './security/useEditSecurity';
import { usePriceEditor } from './security/usePriceEditor';

/**
 * `/ledgers/:lid/securities/:sid` — Securities Detail.
 *
 *   Hero: ticker · name, asset class, latest price + as-of, total qty,
 *   cost basis, market value, unrealized gain.
 *   Tabs under it (the selected one is `?tab=`, Holdings when absent):
 *     Holdings: where it is held today, one row per brokerage with its lots.
 *     Transactions and Prices: every row loaded (the pages fetched back to back),
 *       sorted by any column and filtered; a price opens its editor from its date,
 *       and the Prices tab adds a fresh price.
 *
 * A tab keeps its filter and sort while another is showing.
 */
/** The views under the hero; the URL's `tab`, Holdings when absent. */
export type SecurityTab = 'holdings' | 'transactions' | 'prices';

export function SecurityDetailPage() {
    const { ledgerId, securityId } = useParams({ strict: false }) as {
        ledgerId: string;
        securityId: string;
    };

    const ledgersQuery = useQuery({
        queryKey: ['ledgers'],
        queryFn: fetchVisibleLedgers,
    });
    // A viewer reads the security, its trades and its prices, and edits none of
    // them (the API refuses a viewer every one).
    const { canEdit } = useLedgerRole(ledgerId);
    const detailQuery = useQuery({
        queryKey: ['security', ledgerId, securityId],
        queryFn: () => fetchSecurity(ledgerId, securityId),
    });

    const txnsQuery = useInfiniteQuery({
        queryKey: ['security-transactions', ledgerId, securityId],
        queryFn: ({ pageParam }) =>
            fetchSecurityTransactions(ledgerId, securityId, {
                cursor: pageParam,
                limit: 100,
            }),
        initialPageParam: null as string | null,
        getNextPageParam: (last) => last.cursorForOlder,
        enabled: detailQuery.isSuccess,
    });

    const pricesQuery = useInfiniteQuery({
        queryKey: ['security-prices', ledgerId, securityId],
        queryFn: ({ pageParam }) =>
            fetchSecurityPrices(ledgerId, securityId, {
                cursor: pageParam,
                limit: 200,
            }),
        initialPageParam: null as string | null,
        getNextPageParam: (last) => last.cursorForOlder,
        enabled: detailQuery.isSuccess,
    });
    // Every row is loaded: the tables sort and filter them all.
    useLoadAllPages(txnsQuery);
    useLoadAllPages(pricesQuery);

    const ledger = ledgersQuery.data?.find((l) => l.id === ledgerId);
    const detail = detailQuery.data;

    const [editOpen, setEditOpen] = useState(false);
    // Bumped when the editor is re-seated from the security as it is now (Use current).
    const [editSeat, setEditSeat] = useState(0);
    const queryClient = useQueryClient();
    const [priceEditor, setPriceEditor] = useState<
        | { kind: 'add' }
        | { kind: 'edit'; row: SecurityPriceRow }
        | null
    >(null);

    const search = useSearch({ strict: false }) as { tab?: SecurityTab };
    const tab: SecurityTab = search.tab ?? 'holdings';
    const navigate = useNavigate();
    const selectTab = (next: SecurityTab) =>
        void navigate({ to: '.', search: next === 'holdings' ? {} : { tab: next }, replace: true });
    // A tab is built when first shown and kept, hidden, so its filter and sort stay.
    const [visited, setVisited] = useState<ReadonlySet<SecurityTab>>(() => new Set([tab]));
    if (!visited.has(tab)) setVisited(new Set([...visited, tab]));

    const txnRows = useMemo(
        () => (txnsQuery.data?.pages.flatMap((p) => p.items) ?? []),
        [txnsQuery.data],
    );
    const priceRows = useMemo(
        () => (pricesQuery.data?.pages.flatMap((p) => p.items) ?? []),
        [pricesQuery.data],
    );
    // A price deleted from its Edit price dialog takes its row's edit button
    // with it: focus goes to the next row's, the previous row's, or + Add price
    // (ADR-0023 §L).
    const addPriceRef = useRef<HTMLButtonElement | null>(null);
    const editPriceControl = useRowRemovalFocus(useMemo(() => priceRows.map((p) => p.id), [priceRows]), addPriceRef);

    return (
        <MainArea>
            <TopBar>
                <Breadcrumb
                    items={[
                        {
                            label: ledger?.name ?? 'Ledger',
                            node: ledger ? (
                                <Link
                                    to="/ledgers/$ledgerId"
                                    params={{ ledgerId }}
                                    className="hover:text-text"
                                >
                                    {ledger.name}
                                </Link>
                            ) : (
                                'Ledger'
                            ),
                        },
                        {
                            label: 'Securities',
                            node: (
                                <Link
                                    to="/ledgers/$ledgerId/securities"
                                    params={{ ledgerId }}
                                    className="hover:text-text"
                                >
                                    Securities
                                </Link>
                            ),
                        },
                        {
                            label: detail?.ticker
                                ? `${detail.ticker} · ${detail.name}`
                                : detail?.name ?? 'Security',
                        },
                    ]}
                />
            </TopBar>
            <MainPane>
                <div className="mx-auto max-w-5xl space-y-4 p-5">
                    {detailQuery.isPending ? (
                        <p className="text-sm text-text-subtle">Loading…</p>
                    ) : detailQuery.isError ? (
                        <Panel className="border-state-danger/40 bg-state-danger-soft">
                            <PanelBody>
                                <p role="alert" className="text-sm text-state-danger">
                                    {errorMessage(detailQuery.error, 'Could not load this security.')}
                                </p>
                            </PanelBody>
                        </Panel>
                    ) : detail ? (
                        <>
                            <Hero
                                detail={detail}
                                onEdit={canEdit ? () => setEditOpen(true) : undefined}
                            />
                            <Panel>
                                <nav
                                    role="tablist"
                                    aria-label="Security views"
                                    className="flex items-end border-b border-border px-2 text-xs"
                                >
                                    <ViewTab label="Holdings" selected={tab === 'holdings'} onSelect={() => selectTab('holdings')} />
                                    <ViewTab
                                        label="Transactions"
                                        count={txnsQuery.data?.pages[0]?.totalCount}
                                        selected={tab === 'transactions'}
                                        onSelect={() => selectTab('transactions')}
                                    />
                                    <ViewTab
                                        label="Prices"
                                        count={pricesQuery.data?.pages[0]?.totalCount}
                                        selected={tab === 'prices'}
                                        onSelect={() => selectTab('prices')}
                                    />
                                    {canEdit && tab === 'prices' ? (
                                        <button
                                            ref={addPriceRef}
                                            type="button"
                                            onClick={() => setPriceEditor({ kind: 'add' })}
                                            className="mb-1.5 ml-auto px-2 text-xs font-medium text-accent hover:underline"
                                        >
                                            + Add price
                                        </button>
                                    ) : null}
                                </nav>
                                <div role="tabpanel" aria-label="Holdings" hidden={tab !== 'holdings'}>
                                    {visited.has('holdings') ? (
                                        <SecurityHoldingsTab ledgerId={ledgerId} securityId={securityId} />
                                    ) : null}
                                </div>
                                <div role="tabpanel" aria-label="Transactions" hidden={tab !== 'transactions'}>
                                    {visited.has('transactions') ? (
                                        <SecurityTransactionsTab
                                            ledgerId={ledgerId}
                                            rows={txnRows}
                                            total={txnsQuery.data?.pages[0]?.totalCount ?? 0}
                                            isPending={txnsQuery.isPending}
                                            isError={txnsQuery.isError}
                                            error={txnsQuery.error}
                                            loading={txnsQuery.hasNextPage || txnsQuery.isFetchingNextPage}
                                            onRetry={() => void txnsQuery.fetchNextPage()}
                                        />
                                    ) : null}
                                </div>
                                <div role="tabpanel" aria-label="Prices" hidden={tab !== 'prices'}>
                                    {visited.has('prices') ? (
                                        <SecurityPricesTab
                                            rows={priceRows}
                                            total={pricesQuery.data?.pages[0]?.totalCount ?? 0}
                                            isPending={pricesQuery.isPending}
                                            isError={pricesQuery.isError}
                                            error={pricesQuery.error}
                                            loading={pricesQuery.hasNextPage || pricesQuery.isFetchingNextPage}
                                            onRetry={() => void pricesQuery.fetchNextPage()}
                                            onEdit={canEdit ? (row) => setPriceEditor({ kind: 'edit', row }) : undefined}
                                            editControl={editPriceControl}
                                        />
                                    ) : null}
                                </div>
                            </Panel>
                        </>
                    ) : null}
                </div>
            </MainPane>

            {editOpen && detail ? (
                <EditSecurityDialog
                    key={editSeat}
                    ledgerId={ledgerId}
                    securityId={securityId}
                    initial={detail}
                    onClose={() => setEditOpen(false)}
                    onDiscarded={(current) => {
                        // The security as it is now: the page and a fresh editor show it; a
                        // security that is gone closes the editor and the page reloads.
                        if (current === null) {
                            setEditOpen(false);
                        } else {
                            queryClient.setQueryData(['security', ledgerId, securityId], current);
                            setEditSeat((n) => n + 1);
                        }
                        void queryClient.invalidateQueries({ queryKey: ['security', ledgerId, securityId] });
                        void queryClient.invalidateQueries({ queryKey: ['securities', ledgerId] });
                        void queryClient.invalidateQueries({ queryKey: ['security-components', ledgerId, securityId] });
                    }}
                />
            ) : null}

            {priceEditor !== null ? (
                <PriceDialog
                    ledgerId={ledgerId}
                    securityId={securityId}
                    mode={priceEditor}
                    defaultCurrencyCode={pricesQuery.data ? (pricesQuery.data.pages[0]?.defaultCurrencyCode ?? null) : undefined}
                    onClose={() => setPriceEditor(null)}
                />
            ) : null}
        </MainArea>
    );
}

/**
 * The hero: the security's figures, each in the currency the detail read says
 * it is in. The price is in its own currency. The market value, the cost basis
 * and the unrealized gain sum the holdings across accounts, so they are combined
 * figures in the reporting currency, converted by the server (ADR-0114 D7); the
 * page derives none of them. One that needs a missing rate says "no rate", naming
 * it (ADR-0114 D9); a market value or gain with no current price is a dash. The
 * prices (the latest one, the average cost per share) print through formatPrice,
 * and the money (cost basis, market value, gain) through formatCurrency at its
 * currency's places (ADR-0114 D15). A gain that is printed takes its sign and its
 * red from the figure as it prints, so a residue below one minor unit is a zero,
 * never a red negative zero.
 */
function Hero({
    detail,
    onEdit,
}: {
    detail: SecurityDetail;
    /** Absent for a viewer, who edits nothing. */
    onEdit?: () => void;
}) {
    const figures: SecurityHeroFigures = securityHeroFigures(detail);

    return (
        <Panel>
            <PanelBody>
                <div className="flex items-start justify-between gap-4">
                    <div>
                        <h1 className="flex items-baseline gap-2 text-xl font-semibold tracking-tight">
                            {figures.ticker ? (
                                <span className="font-mono">{figures.ticker}</span>
                            ) : null}
                            <span>{figures.name}</span>
                        </h1>
                        <p className="mt-0.5 text-[0.6875rem] font-medium uppercase tracking-wider text-text-subtle">
                            {figures.classLine}
                        </p>
                    </div>
                    {onEdit ? (
                        <Button variant="secondary" size="sm" onClick={onEdit}>
                            Edit
                        </Button>
                    ) : null}
                </div>
                <div className="mt-4 grid grid-cols-2 gap-4 md:grid-cols-3">
                    {figures.stats.map((stat) => (
                        <Stat
                            key={stat.label}
                            label={stat.label}
                            value={<FigureText figure={stat.figure} />}
                            sublabel={stat.sublabel}
                            tone={stat.tone === 'danger' ? 'negative' : undefined}
                        />
                    ))}
                </div>
            </PanelBody>
        </Panel>
    );
}

function Stat({
    label,
    value,
    sublabel,
    tone,
}: {
    label: string;
    value: ReactNode;
    sublabel?: string;
    /** A loss is red; a gain stays default text, never green (ADR-0023 §H). */
    tone?: 'negative';
}) {
    return (
        <div>
            <p className="text-[0.6875rem] font-medium uppercase tracking-wider text-text-muted">
                {label}
            </p>
            <p
                className={
                    'mt-0.5 font-mono text-base tabular-nums ' +
                    (tone === 'negative' ? 'text-state-danger' : '')
                }
            >
                {value}
            </p>
            {sublabel ? (
                <p className="text-[0.6875rem] text-text-subtle">{sublabel}</p>
            ) : null}
        </div>
    );
}

/** A look-through sleeve row's own key, for its row only; never sent. */
let sleeveKeys = 0;
const newSleeveKey = () => ++sleeveKeys;

/**
 * Controlled multi-asset look-through sleeve editor (ADR-0067): edit the
 * asset-class × optional-region weights the allocation tool decomposes a
 * multi-asset wrapper into. Pure UI — the owning Edit dialog holds the rows and
 * persists them (PUT replace) alongside the rest of the classification on Save.
 * Shown only when the security's asset class is `multi_asset`.
 */
function SleeveEditor({
    rows,
    setRows,
}: {
    rows: SecurityComponent[];
    setRows: (next: SecurityComponent[]) => void;
}) {
    const total = sleevesTotal(rows);
    const sel = 'rounded border border-border bg-surface px-2 py-1 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';
    const update = (i: number, patch: Partial<SecurityComponent>) =>
        setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

    // Each sleeve's own key, kept beside the rows and never sent: a row keyed
    // by its place would hand its DOM to the row after it on a removal, and
    // the focused Remove of the last row would leave the page. A Remove takes
    // its row away, and focus goes to the next row's Remove, the previous
    // row's, or Add sleeve (ADR-0023 §L). Rows loaded afresh get fresh keys.
    const [keys, setKeys] = useState<number[]>(() => rows.map(newSleeveKey));
    if (keys.length !== rows.length) setKeys(rows.map(newSleeveKey));
    const addRef = useRef<HTMLButtonElement | null>(null);
    const removeControl = useRowRemovalFocus(keys, addRef);
    const remove = (i: number) => {
        setKeys(keys.filter((_, j) => j !== i));
        setRows(rows.filter((_, j) => j !== i));
    };
    const add = () => {
        setKeys([...keys, newSleeveKey()]);
        setRows([...rows, newSleeve()]);
    };

    return (
        <div className="flex flex-col gap-2 rounded border border-border/60 bg-surface-muted/20 p-2">
            <div className="flex items-center justify-between">
                <span className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">
                    Look-through sleeves
                </span>
                {/* The warning is the state; a total of 100% is default text, never green (ADR-0023 §H). */}
                <span className={'font-mono text-xs tabular-nums ' + (sleevesTotalIsWhole(total) ? 'text-text' : 'text-state-warning')}>
                    {sleevesTotalText(total)}
                </span>
            </div>
            <p className="text-xs text-text-subtle">
                Weights (should total 100%) used to decompose this multi-asset fund in allocation reports.
            </p>
            {rows.map((r, i) => (
                <div key={keys[i]} className="flex items-center gap-2">
                    <select className={sel} value={r.assetClass} onChange={(e) => update(i, { assetClass: e.target.value })}>
                        {SLEEVE_CLASSES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                    </select>
                    <select className={sel} value={r.region ?? ''} onChange={(e) => update(i, { region: e.target.value || null })}>
                        <option value="">(any region)</option>
                        {REGIONS.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                    </select>
                    <input type="number" min="0" step="0.1" className={sel + ' w-fixed-80px text-right'} value={r.weight}
                        onChange={(e) => update(i, { weight: Number(e.target.value) })} />
                    <button ref={removeControl(keys[i]!)} type="button" className="text-xs text-state-danger" onClick={() => remove(i)}>
                        Remove
                    </button>
                </div>
            ))}
            {rows.length === 0 ? <p className="text-xs text-text-subtle">No sleeves yet.</p> : null}
            <div>
                <Button ref={addRef} type="button" variant="secondary" size="sm" onClick={add}>
                    Add sleeve
                </Button>
            </div>
        </div>
    );
}

function EditSecurityDialog({
    ledgerId,
    securityId,
    initial,
    onClose,
    onDiscarded,
}: {
    ledgerId: string;
    securityId: string;
    initial: SecurityDetail;
    onClose: () => void;
    /** Use current was chosen: seat the page and this editor from `current` (null: it is gone). */
    onDiscarded: (current: SecurityDetail | null) => void;
}) {
    const navigate = useNavigate();
    const editor = useEditSecurity({ ledgerId, securityId, initial, onClose, onDiscarded });
    const { form } = editor;

    function handleSubmit(e: React.FormEvent) {
        e.preventDefault();
        editor.submit();
    }

    const clsSelect = 'w-full rounded border border-border bg-surface px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';

    return (
        <>
        {editor.conflictDialog}
        <Modal open onClose={onClose} titleId="edit-security-title" className="max-w-md">
            <form onSubmit={handleSubmit}>
                <header className="border-b border-border px-4 py-3">
                    <h2 id="edit-security-title" className="text-base font-semibold">
                        Edit security
                    </h2>
                </header>
                <div className="space-y-3 p-4">
                    <SecurityFormFields
                        form={form}
                        errorCode={editor.errorCode}
                        extras={
                            <>
                                <label className="flex flex-col gap-1">
                                    <span className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">Vehicle</span>
                                    <select value={editor.vehicleType} onChange={(e) => editor.setVehicleType(e.target.value)} className={clsSelect}>
                                        <option value="">— None —</option>
                                        {VEHICLE_TYPES.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
                                    </select>
                                </label>
                                <label className="flex flex-col gap-1">
                                    <span className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">Region</span>
                                    <select value={editor.region} onChange={(e) => editor.setRegion(e.target.value)} className={clsSelect}>
                                        <option value="">— None —</option>
                                        {REGIONS.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
                                    </select>
                                </label>
                                {form.assetClass === 'equity' ? (
                                    <div className="flex gap-2">
                                        <label className="flex flex-1 flex-col gap-1">
                                            <span className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">Size</span>
                                            <select value={editor.equitySize} onChange={(e) => editor.setEquitySize(e.target.value)} className={clsSelect}>
                                                <option value="">—</option>
                                                {EQUITY_SIZES.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
                                            </select>
                                        </label>
                                        <label className="flex flex-1 flex-col gap-1">
                                            <span className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">Style</span>
                                            <select value={editor.equityStyle} onChange={(e) => editor.setEquityStyle(e.target.value)} className={clsSelect}>
                                                <option value="">—</option>
                                                {EQUITY_STYLES.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
                                            </select>
                                        </label>
                                    </div>
                                ) : null}
                                {form.assetClass === 'fixed_income' ? (
                                    <div className="flex gap-2">
                                        <label className="flex flex-1 flex-col gap-1">
                                            <span className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">Duration</span>
                                            <select value={editor.fiDuration} onChange={(e) => editor.setFiDuration(e.target.value)} className={clsSelect}>
                                                <option value="">—</option>
                                                {FI_DURATIONS.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
                                            </select>
                                        </label>
                                        <label className="flex flex-1 flex-col gap-1">
                                            <span className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">Credit</span>
                                            <select value={editor.fiCredit} onChange={(e) => editor.setFiCredit(e.target.value)} className={clsSelect}>
                                                <option value="">—</option>
                                                {FI_CREDITS.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
                                            </select>
                                        </label>
                                    </div>
                                ) : null}
                                <label className="flex flex-col gap-1">
                                    <span className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">Tax character</span>
                                    <select value={editor.taxCharacter} onChange={(e) => editor.setTaxCharacter(e.target.value)} className={clsSelect}>
                                        <option value="">— None —</option>
                                        {TAX_CHARACTERS.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
                                    </select>
                                </label>
                                {form.assetClass === 'multi_asset' ? (
                                    <SleeveEditor rows={editor.sleeves} setRows={editor.setSleeves} />
                                ) : null}
                                <label className="flex items-center gap-2 text-sm">
                                    <input
                                        type="checkbox"
                                        checked={editor.isActive}
                                        onChange={(e) => editor.setIsActive(e.target.checked)}
                                    />
                                    <span>Active</span>
                                </label>
                            </>
                        }
                    />
                    {editor.sleevesReadError !== null ? (
                        <p role="alert" className="text-xs text-state-danger">
                            {editor.sleevesReadError}
                        </p>
                    ) : null}
                    {editor.saveError !== null ? (
                        <p role="alert" className="text-xs text-state-danger">
                            {editor.saveError}
                        </p>
                    ) : null}
                </div>
                <footer className="flex items-center justify-between gap-2 border-t border-border bg-surface-muted/30 px-4 py-2">
                    <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                            onClose();
                            void navigate({
                                to: '/ledgers/$ledgerId/securities',
                                params: { ledgerId },
                            });
                        }}
                    >
                        ← Back to catalog
                    </Button>
                    <div className="flex gap-2">
                        <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={onClose}
                            pending={editor.isPending}
                        >
                            Cancel
                        </Button>
                        <Button
                            type="submit"
                            variant="primary"
                            size="sm"
                            disabled={editor.saveDisabled}
                            pending={editor.isPending}
                            pendingLabel="Saving…"
                        >
                            Save
                        </Button>
                    </div>
                </footer>
            </form>
        </Modal>
        </>
    );
}

/**
 * Add / edit / delete a single price point. Mode = add (no row)
 * or edit (existing row pre-fills the inputs). Save dispatches
 * to addSecurityPrice / patchSecurityPrice; delete is only
 * available in edit mode and confirms before firing.
 *
 * A price names its currency (ADR-0114 D5): an added one starts on the security's
 * default (its latest price's currency, else the one its holding accounts agree on),
 * an edited one on its own. With no default the field starts empty and must be
 * filled; nothing defaults to USD.
 */
function PriceDialog({
    ledgerId,
    securityId,
    mode,
    defaultCurrencyCode,
    onClose,
}: {
    ledgerId: string;
    securityId: string;
    mode: { kind: 'add' } | { kind: 'edit'; row: SecurityPriceRow };
    /** `SecurityPricesPage.defaultCurrencyCode`; null when nothing settles one, and
     *  undefined while the prices page has not arrived. */
    defaultCurrencyCode: string | null | undefined;
    onClose: () => void;
}) {
    const editor = usePriceEditor({ ledgerId, securityId, mode, defaultCurrencyCode, onClose });
    const { initial, ids } = editor;

    function handleSubmit(e: React.FormEvent) {
        e.preventDefault();
        editor.submit();
    }

    return (
        <>
            <Modal
                open
                onClose={onClose}
                titleId="price-dialog-title"
                className="max-w-md"
            >
                <form onSubmit={handleSubmit}>
                    <header className="border-b border-border px-4 py-3">
                        <h2
                            id="price-dialog-title"
                            className="text-base font-semibold"
                        >
                            {mode.kind === 'add' ? 'Add price' : 'Edit price'}
                        </h2>
                    </header>
                <div className="space-y-3 p-4">
                    <label className="flex flex-col gap-1">
                        <span className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">Date *</span>
                        <input
                            type="date"
                            value={editor.priceDate}
                            onChange={(e) => editor.setPriceDate(e.target.value)}
                            required
                            className="w-full rounded border border-border bg-surface px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        />
                    </label>
                    {/* Price, High and Low name their field with `htmlFor`, not by
                        wrapping it: the symbol inside the field is not part of its
                        label. */}
                    <div className="flex flex-col gap-1">
                        <label htmlFor={ids.priceId} className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">Price *</label>
                        <MoneyInput
                            id={ids.priceId}
                            price
                            currency={editor.priceCurrency}
                            value={editor.priceStr}
                            onValueChange={editor.setPriceStr}
                            required
                            autoFocus={mode.kind === 'add'}
                            className="w-full rounded border border-border bg-surface px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        />
                    </div>
                    <div className="flex flex-col gap-1">
                        <label htmlFor={ids.currencyId} className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">Currency *</label>
                        <input
                            id={ids.currencyId}
                            aria-describedby={ids.currencyHintId}
                            type="text"
                            value={editor.currencyStr}
                            onChange={(e) => editor.setCurrencyStr(e.target.value)}
                            required
                            maxLength={3}
                            autoComplete="off"
                            spellCheck={false}
                            placeholder="e.g. USD"
                            aria-invalid={editor.errorCode === 'security-price-currency-invalid' || editor.errorCode === 'security-price-currency-required' ? true : undefined}
                            className="w-full rounded border border-border bg-surface px-3 py-1.5 font-mono text-sm uppercase focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent aria-invalid:border-state-danger"
                        />
                        <span id={ids.currencyHintId} className="text-xs text-text-subtle">
                            {editor.currencyHint}
                        </span>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                        <div className="flex flex-col gap-1">
                            <label htmlFor={ids.highId} className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">High</label>
                            <MoneyInput
                                id={ids.highId}
                                price
                                currency={editor.priceCurrency}
                                value={editor.highStr}
                                onValueChange={editor.setHighStr}
                                className="w-full rounded border border-border bg-surface px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                            />
                        </div>
                        <div className="flex flex-col gap-1">
                            <label htmlFor={ids.lowId} className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">Low</label>
                            <MoneyInput
                                id={ids.lowId}
                                price
                                currency={editor.priceCurrency}
                                value={editor.lowStr}
                                onValueChange={editor.setLowStr}
                                className="w-full rounded border border-border bg-surface px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                            />
                        </div>
                    </div>
                    <label className="flex flex-col gap-1">
                        <span className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">Volume</span>
                        <input
                            type="number"
                            step="1"
                            value={editor.volumeStr}
                            onChange={(e) => editor.setVolumeStr(e.target.value)}
                            className="w-full rounded border border-border bg-surface px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        />
                    </label>
                    {editor.errorMessage !== null ? (
                        <p role="alert" className="text-xs text-state-danger">
                            {editor.errorMessage}
                        </p>
                    ) : null}
                </div>
                <footer className="flex items-center justify-between gap-2 border-t border-border bg-surface-muted/30 px-4 py-2">
                    {mode.kind === 'edit' ? (
                        <Button
                            type="button"
                            variant="danger"
                            size="sm"
                            onClick={editor.requestDelete}
                            pending={editor.busy}
                        >
                            <PendingLabel pending={editor.isDeleting} label="Delete price" pendingLabel="Deleting…" />
                        </Button>
                    ) : (
                        <span />
                    )}
                    <div className="flex gap-2">
                        <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={onClose}
                            pending={editor.busy}
                        >
                            Cancel
                        </Button>
                        <Button
                            type="submit"
                            variant="primary"
                            size="sm"
                            disabled={editor.saveDisabled}
                            pending={editor.busy}
                            pendingLabel="Saving…"
                        >
                            Save
                        </Button>
                    </div>
                </footer>
                </form>
            </Modal>

            {mode.kind === 'edit' ? (
                <ConfirmDialog
                    open={editor.confirmDelete}
                    variant="danger"
                    title="Delete price?"
                    body={`Delete the price recorded on ${formatDate(initial!.asOf)}?`}
                    confirmLabel="Delete"
                    isConfirming={editor.isDeleting}
                    onConfirm={editor.confirmDeleteNow}
                    onCancel={editor.cancelDelete}
                />
            ) : null}
            {editor.conflictDialog}
        </>
    );
}
