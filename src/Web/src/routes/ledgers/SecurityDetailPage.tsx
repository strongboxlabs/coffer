import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import {
    useQuery,
    useQueryClient,
    useInfiniteQuery,
} from '@tanstack/react-query';
import { useMutation } from '@/lib/mutation';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';

import {
    ApiError,
    addSecurityPrice,
    deleteSecurityPrice,
    fetchSecurity,
    fetchSecurityPrices,
    fetchSecurityTransactions,
    fetchSecurityComponents,
    replaceSecurityComponents,
    fetchVisibleLedgers,
    patchSecurity,
    patchSecurityPrice,
} from '@/lib/api';
import type {
    CreateSecurityPriceRequest,
    PatchSecurityPriceRequest,
    PatchSecurityRequest,
    SecurityComponent,
    SecurityDetail,
    SecurityPriceRow,
} from '@/lib/types';
import type { SecurityVersionAnswer } from '@/lib/types/security';
import { securityConflictLines } from './securityConflictLines';
import { Breadcrumb } from '@/components/ui/Breadcrumb';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useEntityConflict, type EntityGuarded } from '@/components/conflict/useEntityConflict';
import { useLedgerRole } from '@/lib/useLedgerRole';
import { Modal } from '@/components/ui/Modal';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { PendingLabel } from '@/components/ui/PendingLabel';
import { useRowRemovalFocus } from '@/components/ui/rowRemovalFocus';
import { SecurityFormFields, useSecurityForm } from './components/SecurityForm';
import { ViewTab } from '@/components/ui/ViewTab';
import { useLoadAllPages } from '@/lib/useLoadAllPages';
import { Panel, PanelBody } from '@/components/ui/Panel';
import {
    MainArea,
    MainPane,
    TopBar,
} from '@/components/ui/SidebarLayout';
import { formatLedgerDate as formatDate, todayInputValue } from '@/lib/dates';
import { errorMessage } from '@/lib/errorMessage';
import { invalidateHomeReads } from '@/lib/registerInvalidation';
import {
    atDisplayPrecision, formatCurrency, formatPrice, formatQuantity, pricePlacesCap, quotientAtPlaces,
} from '@/lib/money';
import { NoRate } from './home/Money';
import { SecurityHoldingsTab } from './security/SecurityHoldingsTab';
import { SecurityPricesTab } from './security/SecurityPricesTab';
import { SecurityTransactionsTab } from './security/SecurityTransactionsTab';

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
    // The totals are the server's, in the reporting currency; each is null when a rate
    // it needs is missing, naming it (ADR-0114 D7, D9).
    const basis = detail.totalCostBasis;
    const marketValue = detail.marketValue;
    const unrealized = detail.unrealizedGain;
    const price = detail.priceCurrencyCode;
    const cost = detail.costBasisCurrencyCode;
    // Worked out exactly and rounded once, at the most places a price prints at, so the
    // figure is the quotient of the decimals and not of two doubles.
    const costPerShare =
        detail.totalQuantity !== 0 && basis !== null
            ? quotientAtPlaces(basis, detail.totalQuantity, pricePlacesCap(cost))
            : null;
    const valueCurrency = detail.marketValueCurrencyCode;
    const gainCurrency = detail.unrealizedGainCurrencyCode;
    const shownGain = unrealized === null ? null : atDisplayPrecision(unrealized, gainCurrency);

    return (
        <Panel>
            <PanelBody>
                <div className="flex items-start justify-between gap-4">
                    <div>
                        <h1 className="flex items-baseline gap-2 text-xl font-semibold tracking-tight">
                            {detail.ticker ? (
                                <span className="font-mono">{detail.ticker}</span>
                            ) : null}
                            <span>{detail.name}</span>
                        </h1>
                        <p className="mt-0.5 text-[0.6875rem] font-medium uppercase tracking-wider text-text-subtle">
                            {detail.assetClass?.replace(/_/g, ' ') ?? 'unclassified'}
                            {!detail.isActive ? ' · deactivated' : ''}
                        </p>
                    </div>
                    {onEdit ? (
                        <Button variant="secondary" size="sm" onClick={onEdit}>
                            Edit
                        </Button>
                    ) : null}
                </div>
                <div className="mt-4 grid grid-cols-2 gap-4 md:grid-cols-3">
                    <Stat
                        label="Latest price"
                        value={
                            detail.latestPrice !== null
                                ? formatPrice(detail.latestPrice, price)
                                : '—'
                        }
                        sublabel={
                            detail.latestPriceAsOf
                                ? `as of ${formatDate(detail.latestPriceAsOf)}`
                                : undefined
                        }
                    />
                    <Stat
                        label="Total quantity"
                        value={
                            detail.totalQuantity !== 0
                                ? formatQuantity(detail.totalQuantity)
                                : '0'
                        }
                    />
                    <Stat
                        label="Cost basis"
                        value={basis === null ? <NoRate missing={detail.costBasisRateUnavailable} /> : formatCurrency(basis, cost)}
                        sublabel={
                            costPerShare !== null
                                ? `avg ${formatPrice(costPerShare, cost)}/sh`
                                : undefined
                        }
                    />
                    <Stat
                        label="Market value"
                        value={
                            marketValue !== null ? formatCurrency(marketValue, valueCurrency)
                                : detail.marketValueRateUnavailable.length > 0 ? <NoRate missing={detail.marketValueRateUnavailable} />
                                : '—'
                        }
                    />
                    <Stat
                        label="Unrealized"
                        value={
                            shownGain !== null ? formatCurrency(shownGain, gainCurrency)
                                : detail.unrealizedGainRateUnavailable.length > 0 ? <NoRate missing={detail.unrealizedGainRateUnavailable} />
                                : '—'
                        }
                        tone={shownGain !== null && shownGain < 0 ? 'negative' : undefined}
                    />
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

const LT_CLASSES = ['equity', 'fixed_income', 'cash', 'real_assets', 'alternative'];
const LT_REGIONS = ['us', 'developed_ex_us', 'emerging', 'global', 'na'];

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
    const total = rows.reduce((s, r) => s + (Number.isFinite(r.weight) ? r.weight : 0), 0);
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
        setRows([...rows, { assetClass: 'equity', region: null, weight: 0 }]);
    };

    return (
        <div className="flex flex-col gap-2 rounded border border-border/60 bg-surface-muted/20 p-2">
            <div className="flex items-center justify-between">
                <span className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">
                    Look-through sleeves
                </span>
                {/* The warning is the state; a total of 100% is default text, never green (ADR-0023 §H). */}
                <span className={'font-mono text-xs tabular-nums ' + (Math.abs(total - 100) < 0.05 ? 'text-text' : 'text-state-warning')}>
                    {total.toFixed(1)}%
                </span>
            </div>
            <p className="text-xs text-text-subtle">
                Weights (should total 100%) used to decompose this multi-asset fund in allocation reports.
            </p>
            {rows.map((r, i) => (
                <div key={keys[i]} className="flex items-center gap-2">
                    <select className={sel} value={r.assetClass} onChange={(e) => update(i, { assetClass: e.target.value })}>
                        {LT_CLASSES.map((c) => <option key={c} value={c}>{c.replace(/_/g, ' ')}</option>)}
                    </select>
                    <select className={sel} value={r.region ?? ''} onChange={(e) => update(i, { region: e.target.value || null })}>
                        <option value="">(any region)</option>
                        {LT_REGIONS.map((c) => <option key={c} value={c}>{c.replace(/_/g, ' ')}</option>)}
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

/** What the editor's Save came to: sent, or the reader chose the security as it is now. */
type SaveOutcome = { discarded: false } | { discarded: true; current: SecurityDetail | null };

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
    const queryClient = useQueryClient();
    const navigate = useNavigate();

    const form = useSecurityForm(initial);
    const [isActive, setIsActive] = useState(initial.isActive);
    // Rich classification (ADR-0067).
    const [vehicleType, setVehicleType] = useState(initial.vehicleType ?? '');
    const [region, setRegion] = useState(initial.region ?? '');
    const [equitySize, setEquitySize] = useState(initial.equitySize ?? '');
    const [equityStyle, setEquityStyle] = useState(initial.equityStyle ?? '');
    const [fiDuration, setFiDuration] = useState(initial.fiDuration ?? '');
    const [fiCredit, setFiCredit] = useState(initial.fiCredit ?? '');
    const [taxCharacter, setTaxCharacter] = useState(initial.taxCharacter ?? '');
    // Look-through sleeves (ADR-0067) — loaded + persisted only for multi_asset.
    const [sleeves, setSleeves] = useState<SecurityComponent[]>([]);
    const componentsQuery = useQuery({
        queryKey: ['security-components', ledgerId, securityId],
        queryFn: () => fetchSecurityComponents(ledgerId, securityId),
        enabled: initial.assetClass === 'multi_asset',
    });
    // Seeded once, when the sleeves first load: a refetch while the editor is open (window
    // focus, another save) must not replace sleeves the person has been editing.
    const sleevesSeeded = useRef(false);
    useEffect(() => {
        if (!componentsQuery.data || sleevesSeeded.current) return;
        sleevesSeeded.current = true;
        setSleeves(componentsQuery.data.map((r) => ({ ...r })));
    }, [componentsQuery.data]);

    // The version the editor's form was read at, and then each request's answer (FU-100):
    // the PATCH and the component replace are sequenced, the second sends what the first
    // answered. Read inside the mutation, so a re-seat (Use current) is picked up.
    const conflict = useEntityConflict();
    const versionRef = useRef(initial.version);
    // The save is two requests. Once the first has committed, what it changed is saved
    // whatever the second comes to, and the page behind the editor must show it.
    const patchCommitted = useRef(false);
    const refreshAfterCommit = () => {
        queryClient.invalidateQueries({ queryKey: ['security', ledgerId, securityId] });
        queryClient.invalidateQueries({ queryKey: ['securities', ledgerId] });
        queryClient.invalidateQueries({ queryKey: ['security-components', ledgerId, securityId] });
        // An edited security can value its holdings differently, and the
        // sidebar's figures include their market value (FU-052), and so do
        // the home screen's.
        queryClient.invalidateQueries({ queryKey: ['accounts', ledgerId] });
        invalidateHomeReads(queryClient, ledgerId);
    };
    const patchMutation = useMutation({
        mutationFn: async (body: Omit<PatchSecurityRequest, 'version'>): Promise<SaveOutcome> => {
            patchCommitted.current = false;
            const patched = await conflict.guard<SecurityVersionAnswer, SecurityDetail>({
                noun: 'security',
                action: 'save',
                version: versionRef.current,
                send: (v) => patchSecurity(ledgerId, securityId, { ...body, version: v }),
                lines: (current) => securityConflictLines(body, current),
            });
            if (patched.discarded) return { discarded: true, current: patched.current };
            versionRef.current = patched.value.version;
            patchCommitted.current = true;
            // At once, not when the whole save ends: the second request may wait on the
            // reader's answer to a conflict, and the page behind the editor already differs.
            refreshAfterCommit();
            // Persist sleeves when this is — or was — a multi-asset security:
            // replace with the edited set when multi_asset, clear when switched away.
            const components = form.assetClass === 'multi_asset'
                ? sleeves
                : initial.assetClass === 'multi_asset' ? [] : null;
            if (components !== null) {
                const replaced = await conflict.guard<SecurityVersionAnswer, SecurityDetail>({
                    noun: 'security',
                    action: 'save',
                    version: versionRef.current,
                    send: (v) => replaceSecurityComponents(ledgerId, securityId, components, v),
                    // Keep mine sends only the sleeves again; the fields were saved by the
                    // first request and are not part of this one.
                    note: 'Your changes to the security\u2019s fields are saved. Only the sleeves are not: '
                        + 'Keep mine saves them now, Use current drops them.',
                });
                if (replaced.discarded) return { discarded: true, current: replaced.current };
                versionRef.current = replaced.value.version;
            }
            return { discarded: false };
        },
        onSuccess: (result) => {
            if (patchCommitted.current) refreshAfterCommit();
            if (result.discarded) {
                // Use current: the editor shows the security as it is now, nothing more is sent.
                onDiscarded(result.current);
                return;
            }
            onClose();
        },

    });

    const errorCode = patchMutation.error instanceof ApiError
        ? patchMutation.error.code
        : undefined;

    function handleSubmit(e: React.FormEvent) {
        e.preventDefault();
        patchMutation.mutate({
            ...form.buildPatchShared(),
            isActive,
            // Classification (ADR-0067): '' clears each. Style axes are sent only
            // for their asset class so the other pair is cleared when switching.
            vehicleType,
            region,
            equitySize: form.assetClass === 'equity' ? equitySize : '',
            equityStyle: form.assetClass === 'equity' ? equityStyle : '',
            fiDuration: form.assetClass === 'fixed_income' ? fiDuration : '',
            fiCredit: form.assetClass === 'fixed_income' ? fiCredit : '',
            taxCharacter,
        });
    }

    const clsSelect = 'w-full rounded border border-border bg-surface px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';

    return (
        <>
        {conflict.dialog}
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
                        errorCode={errorCode}
                        extras={
                            <>
                                <label className="flex flex-col gap-1">
                                    <span className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">Vehicle</span>
                                    <select value={vehicleType} onChange={(e) => setVehicleType(e.target.value)} className={clsSelect}>
                                        <option value="">— None —</option>
                                        {['mutual_fund', 'etf', 'stock', 'money_market', 'cit', 'separate_account', 'plan_529', 'option', 'cd', 'bond', 'other']
                                            .map((v) => <option key={v} value={v}>{v.replace(/_/g, ' ')}</option>)}
                                    </select>
                                </label>
                                <label className="flex flex-col gap-1">
                                    <span className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">Region</span>
                                    <select value={region} onChange={(e) => setRegion(e.target.value)} className={clsSelect}>
                                        <option value="">— None —</option>
                                        {['us', 'developed_ex_us', 'emerging', 'global', 'na']
                                            .map((v) => <option key={v} value={v}>{v.replace(/_/g, ' ')}</option>)}
                                    </select>
                                </label>
                                {form.assetClass === 'equity' ? (
                                    <div className="flex gap-2">
                                        <label className="flex flex-1 flex-col gap-1">
                                            <span className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">Size</span>
                                            <select value={equitySize} onChange={(e) => setEquitySize(e.target.value)} className={clsSelect}>
                                                <option value="">—</option>
                                                {['large', 'mid', 'small'].map((v) => <option key={v} value={v}>{v}</option>)}
                                            </select>
                                        </label>
                                        <label className="flex flex-1 flex-col gap-1">
                                            <span className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">Style</span>
                                            <select value={equityStyle} onChange={(e) => setEquityStyle(e.target.value)} className={clsSelect}>
                                                <option value="">—</option>
                                                {['value', 'blend', 'growth'].map((v) => <option key={v} value={v}>{v}</option>)}
                                            </select>
                                        </label>
                                    </div>
                                ) : null}
                                {form.assetClass === 'fixed_income' ? (
                                    <div className="flex gap-2">
                                        <label className="flex flex-1 flex-col gap-1">
                                            <span className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">Duration</span>
                                            <select value={fiDuration} onChange={(e) => setFiDuration(e.target.value)} className={clsSelect}>
                                                <option value="">—</option>
                                                {['short', 'intermediate', 'long'].map((v) => <option key={v} value={v}>{v}</option>)}
                                            </select>
                                        </label>
                                        <label className="flex flex-1 flex-col gap-1">
                                            <span className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">Credit</span>
                                            <select value={fiCredit} onChange={(e) => setFiCredit(e.target.value)} className={clsSelect}>
                                                <option value="">—</option>
                                                {['government', 'investment_grade', 'high_yield'].map((v) => <option key={v} value={v}>{v.replace(/_/g, ' ')}</option>)}
                                            </select>
                                        </label>
                                    </div>
                                ) : null}
                                <label className="flex flex-col gap-1">
                                    <span className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">Tax character</span>
                                    <select value={taxCharacter} onChange={(e) => setTaxCharacter(e.target.value)} className={clsSelect}>
                                        <option value="">— None —</option>
                                        <option value="taxable">taxable</option>
                                        <option value="tax_managed">tax-managed</option>
                                        <option value="tax_exempt">tax-exempt</option>
                                    </select>
                                </label>
                                {form.assetClass === 'multi_asset' ? (
                                    <SleeveEditor rows={sleeves} setRows={setSleeves} />
                                ) : null}
                                <label className="flex items-center gap-2 text-sm">
                                    <input
                                        type="checkbox"
                                        checked={isActive}
                                        onChange={(e) => setIsActive(e.target.checked)}
                                    />
                                    <span>Active</span>
                                </label>
                            </>
                        }
                    />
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
                            pending={patchMutation.isPending}
                        >
                            Cancel
                        </Button>
                        <Button
                            type="submit"
                            variant="primary"
                            size="sm"
                            disabled={!form.isValid}
                            pending={patchMutation.isPending}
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
    const queryClient = useQueryClient();
    const initial = mode.kind === 'edit' ? mode.row : null;

    const [priceDate, setPriceDate] = useState(() =>
        initial !== null
            ? initial.asOf.slice(0, 10)
            // The reader's own day: the UTC one is tomorrow in an evening west of UTC.
            : todayInputValue(),
    );
    const [priceStr, setPriceStr] = useState(() =>
        initial !== null ? String(initial.price) : '',
    );
    const [highStr, setHighStr] = useState(() =>
        initial?.high !== null && initial?.high !== undefined
            ? String(initial.high)
            : '',
    );
    const [lowStr, setLowStr] = useState(() =>
        initial?.low !== null && initial?.low !== undefined
            ? String(initial.low)
            : '',
    );
    const [volumeStr, setVolumeStr] = useState(() =>
        initial?.volume !== null && initial?.volume !== undefined
            ? String(initial.volume)
            : '',
    );
    const currencyId = useId();
    const currencyHintId = useId();
    const priceId = useId();
    const highId = useId();
    const lowId = useId();
    // What the reader typed, or null while they have typed nothing: until then the field
    // shows the prefill, which can arrive after the dialog opens (the prices page may
    // still be loading when + Add price is pressed).
    const [typedCurrency, setCurrencyStr] = useState<string | null>(() =>
        initial !== null ? initial.currencyCode : null,
    );
    const currencyStr = typedCurrency ?? defaultCurrencyCode ?? '';

    const invalidate = () => {
        queryClient.invalidateQueries({
            queryKey: ['security', ledgerId, securityId],
        });
        queryClient.invalidateQueries({
            queryKey: ['security-prices', ledgerId, securityId],
        });
        queryClient.invalidateQueries({
            queryKey: ['securities', ledgerId],
        });
        // A price moves the market value of every account holding the
        // security, which the sidebar's figures include (FU-052), and the
        // home screen's balances (ADR-0079).
        queryClient.invalidateQueries({
            queryKey: ['accounts', ledgerId],
        });
        invalidateHomeReads(queryClient, ledgerId);
    };

    // A price write checks and bumps the SECURITY's version (FU-100, ADR-0126). The version
    // is the one the dialog opened on, with the price it shows: a refetch of the page's
    // security while the dialog is open (another price written meanwhile) is not adopted,
    // so the write conflicts instead of overwriting it.
    const conflict = useEntityConflict();
    const [openedVersion] = useState(
        () => queryClient.getQueryData<SecurityDetail>(['security', ledgerId, securityId])?.version,
    );
    const securityVersion = (): number => {
        if (openedVersion === undefined) throw new Error('The security has not loaded yet.');
        return openedVersion;
    };
    // Use current: the page shows the security as it is now and nothing more is sent.
    const settle = (result: EntityGuarded<unknown, SecurityDetail>) => {
        if (result.discarded) {
            if (result.current !== null)
                queryClient.setQueryData(['security', ledgerId, securityId], result.current);
        }
        invalidate();
        onClose();
    };

    const addMutation = useMutation({
        mutationFn: (body: Omit<CreateSecurityPriceRequest, 'version'>) =>
            conflict.guard<{ priceId: string }, SecurityDetail>({
                noun: 'security',
                action: 'save',
                version: securityVersion(),
                send: (v) => addSecurityPrice(ledgerId, securityId, { ...body, version: v }),
            }),
        onSuccess: settle,
    });
    const patchMutation = useMutation({
        mutationFn: (body: Omit<PatchSecurityPriceRequest, 'version'>) =>
            conflict.guard<void, SecurityDetail>({
                noun: 'security',
                action: 'save',
                version: securityVersion(),
                send: (v) => patchSecurityPrice(ledgerId, securityId, initial!.id, { ...body, version: v }),
            }),
        onSuccess: settle,
    });
    const deleteMutation = useMutation({
        mutationFn: () =>
            conflict.guard<void, SecurityDetail>({
                noun: 'security',
                action: 'delete',
                version: securityVersion(),
                send: (v) => deleteSecurityPrice(ledgerId, securityId, initial!.id, v),
            }),
        onSuccess: settle,
    });

    const [confirmDelete, setConfirmDelete] = useState(false);

    const busy =
        addMutation.isPending || patchMutation.isPending || deleteMutation.isPending;
    const errorCode = (() => {
        const e =
            addMutation.error ??
            patchMutation.error ??
            deleteMutation.error;
        return e instanceof ApiError ? e.code : undefined;
    })();
    const errorMessage = errorMessageForCode(errorCode);

    const priceNum = Number(priceStr);
    const currency = currencyStr.trim().toUpperCase();
    // The symbol Price, High and Low show: the Currency field's, live as it is typed.
    // While the code is partial or not three characters, which the server refuses, the
    // formatter cannot take it and the fields show none (lib/money currencyAffix;
    // ADR-0114 D5, D14). A price is not money, so nothing here is rounded (ADR-0114 D15).
    const priceCurrency = currency.length > 0 ? currency : null;
    const saveDisabled =
        priceStr.trim().length === 0 ||
        Number.isNaN(priceNum) ||
        priceNum <= 0 ||
        priceDate.length === 0 ||
        currency.length === 0;

    function handleSubmit(e: React.FormEvent) {
        e.preventDefault();
        if (busy || saveDisabled) return;
        const high = highStr.trim().length === 0 ? null : Number(highStr);
        const low = lowStr.trim().length === 0 ? null : Number(lowStr);
        const volume = volumeStr.trim().length === 0 ? null : Number(volumeStr);

        // price_date is a calendar DATE (ADR-0070); send the bare YYYY-MM-DD the
        // date input already holds — the API binds it straight to a DateOnly.
        if (mode.kind === 'add') {
            addMutation.mutate({
                price: priceNum,
                priceDate,
                currencyCode: currency,
                high: high === null || Number.isNaN(high) ? null : high,
                low: low === null || Number.isNaN(low) ? null : low,
                volume: volume === null || Number.isNaN(volume) ? null : volume,
            });
        } else {
            patchMutation.mutate({
                price: priceNum,
                priceDate,
                // Sent only when changed: a PATCH leaves an absent field as it is.
                ...(currency !== initial?.currencyCode ? { currencyCode: currency } : {}),
                high: high === null || Number.isNaN(high) ? null : high,
                low: low === null || Number.isNaN(low) ? null : low,
                volume: volume === null || Number.isNaN(volume) ? null : volume,
            });
        }
    }

    function handleDelete() {
        if (mode.kind !== 'edit') return;
        // Confirm-before-fire: the price is a single historical data point
        // and the delete is reversible only via re-entry, so a deliberate
        // confirmation is the right gate.
        setConfirmDelete(true);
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
                            value={priceDate}
                            onChange={(e) => setPriceDate(e.target.value)}
                            required
                            className="w-full rounded border border-border bg-surface px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        />
                    </label>
                    {/* Price, High and Low name their field with `htmlFor`, not by
                        wrapping it: the symbol inside the field is not part of its
                        label. */}
                    <div className="flex flex-col gap-1">
                        <label htmlFor={priceId} className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">Price *</label>
                        <MoneyInput
                            id={priceId}
                            price
                            currency={priceCurrency}
                            value={priceStr}
                            onValueChange={setPriceStr}
                            required
                            autoFocus={mode.kind === 'add'}
                            className="w-full rounded border border-border bg-surface px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        />
                    </div>
                    <div className="flex flex-col gap-1">
                        <label htmlFor={currencyId} className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">Currency *</label>
                        <input
                            id={currencyId}
                            aria-describedby={currencyHintId}
                            type="text"
                            value={currencyStr}
                            onChange={(e) => setCurrencyStr(e.target.value)}
                            required
                            maxLength={3}
                            autoComplete="off"
                            spellCheck={false}
                            placeholder="e.g. USD"
                            aria-invalid={errorCode === 'security-price-currency-invalid' || errorCode === 'security-price-currency-required' ? true : undefined}
                            className="w-full rounded border border-border bg-surface px-3 py-1.5 font-mono text-sm uppercase focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent aria-invalid:border-state-danger"
                        />
                        <span id={currencyHintId} className="text-xs text-text-subtle">
                            {initial === null && defaultCurrencyCode === null
                                ? 'Nothing settles this security\'s currency yet: it has no price, and the accounts holding it do not share one. Name the currency the price is quoted in.'
                                : 'The currency the price is quoted in, as a 3-letter code.'}
                        </span>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                        <div className="flex flex-col gap-1">
                            <label htmlFor={highId} className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">High</label>
                            <MoneyInput
                                id={highId}
                                price
                                currency={priceCurrency}
                                value={highStr}
                                onValueChange={setHighStr}
                                className="w-full rounded border border-border bg-surface px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                            />
                        </div>
                        <div className="flex flex-col gap-1">
                            <label htmlFor={lowId} className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">Low</label>
                            <MoneyInput
                                id={lowId}
                                price
                                currency={priceCurrency}
                                value={lowStr}
                                onValueChange={setLowStr}
                                className="w-full rounded border border-border bg-surface px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                            />
                        </div>
                    </div>
                    <label className="flex flex-col gap-1">
                        <span className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">Volume</span>
                        <input
                            type="number"
                            step="1"
                            value={volumeStr}
                            onChange={(e) => setVolumeStr(e.target.value)}
                            className="w-full rounded border border-border bg-surface px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        />
                    </label>
                    {errorMessage !== null ? (
                        <p role="alert" className="text-xs text-state-danger">
                            {errorMessage}
                        </p>
                    ) : null}
                </div>
                <footer className="flex items-center justify-between gap-2 border-t border-border bg-surface-muted/30 px-4 py-2">
                    {mode.kind === 'edit' ? (
                        <Button
                            type="button"
                            variant="danger"
                            size="sm"
                            onClick={handleDelete}
                            pending={busy}
                        >
                            <PendingLabel pending={deleteMutation.isPending} label="Delete price" pendingLabel="Deleting…" />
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
                            pending={busy}
                        >
                            Cancel
                        </Button>
                        <Button
                            type="submit"
                            variant="primary"
                            size="sm"
                            disabled={saveDisabled}
                            pending={busy}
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
                    open={confirmDelete}
                    variant="danger"
                    title="Delete price?"
                    body={`Delete the price recorded on ${formatDate(initial!.asOf)}?`}
                    confirmLabel="Delete"
                    isConfirming={deleteMutation.isPending}
                    onConfirm={() =>
                        deleteMutation.mutate(undefined, {
                            onSettled: () => setConfirmDelete(false),
                        })
                    }
                    onCancel={() => setConfirmDelete(false)}
                />
            ) : null}
            {conflict.dialog}
        </>
    );
}

function errorMessageForCode(code: string | undefined): string | null {
    switch (code) {
        case 'security-price-required':
            return 'Price must be a positive number.';
        case 'security-price-date-required':
            return 'Date is required.';
        case 'security-price-date-conflict':
            return 'A price for this date already exists. Edit that row instead, or pick a different date.';
        case 'security-price-high-low-invalid':
            return 'High must be greater than or equal to Low.';
        case 'security-price-not-in-security':
            return 'This price no longer exists. Close the dialog and refresh.';
        case 'security-price-currency-required':
            return 'Name the currency this price is quoted in: the security has no price yet, and the accounts holding it do not share a currency to take.';
        case 'security-price-currency-invalid':
            return 'The currency must be a 3-letter code, such as USD or EUR.';
        case undefined:
        case null:
            return null;
        default:
            return 'Could not save the price.';
    }
}
