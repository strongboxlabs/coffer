import type { MouseEvent, ReactNode } from 'react';
import type { ReconStatus, RegisterRow as RegisterRowUnion } from '@/lib/types';

import { StatusBadge } from '@/components/ui/StatusBadge';

import { registerRowChrome } from './registerRowChrome';
import { RegisterRowLead } from './RegisterRowLead';
import type { RowStatus } from './registerStatus';

// ---------------------------------------------------------------------------
// Shared, strategy-driven register-row shell (ADR-0030 reuse).
//
// This ONE component replaced six near-duplicate row components that each
// re-declared the same scaffolding and differed only in (a) their domain
// cells and (b) a handful of per-register variant tweaks:
//
//   * bank:        BankTxnRow, SplitParentRowCells, SplitLegRowCells
//                  (was bank/BankRegisterRow.tsx)
//   * investment:  InvestmentTxnRow, InvestmentSplitParentRow,
//                  InvestmentSplitLegRow + the InvestmentRow dispatcher
//                  (was investment/InvestmentRow.tsx)
//
// The split is now shell vs. strategy:
//
//   * The SHELL (this file) owns everything common to every register
//     row of every variant: the `role="row"` container + its grid
//     template / state chrome / interaction wiring, the shared
//     RegisterRowLead (checkbox + status-cycle button) for txn /
//     split-parent rows, the two blank lead cells for split-leg rows,
//     and the data-* / aria-* attributes the tests + CSS depend on.
//   * The STRATEGY (strategies/bankRowStrategy + investmentRowStrategy)
//     owns the cells AFTER the lead (date ... amount ... balance) for
//     all three variants via one `renderBody` switch, plus the per-
//     register grid template + container layout classes that genuinely
//     differ (bank rows are `min-h-control-36px items-center`, investment rows are
//     `items-start py-1.5`).
//
// Rendering is byte-for-byte identical to the six components this
// replaced: the per-variant JSX was relocated verbatim into each
// strategy's `renderBody`, and every className / chip / tree-glyph /
// expand affordance / data-attr is preserved exactly. The shell is
// generic over the row shape (`R extends RegisterRow`) so bank
// instantiates it with `BankRow` and investment with `InvestmentRow`,
// with no coercion at the call sites.
// ---------------------------------------------------------------------------

export type RegisterRowVariant = 'txn' | 'split-parent' | 'split-leg';

/** Context handed to a strategy's `renderBody`. Carries the discriminant
 *  the strategy switches on plus the formatting context + (for a
 *  split-parent) the expand control the strategy injects into its own
 *  category / description slot, exactly where each register currently
 *  puts it. */
export interface RegisterRowBodyCtx<R = unknown> {
    variant: RegisterRowVariant;
    currency: string;
    today: Date;
    /** True when this register shows the row read-only (the row's
     *  `isReadOnly`): a split line seen from its other side, or an investment
     *  event's counterpart. Drives the "↗ Split" / "↗ Investment" badge in
     *  the strategy's slot after the date, never in the payee cell. */
    isReadOnly: boolean;
    /** Ledger account-id → full slash path (`Food/Groceries`), built once
     *  per page from the accounts list. Strategies use it to render a
     *  category's full chain instead of its bare leaf name. Optional /
     *  may be absent while accounts load — strategies fall back to the
     *  leaf name via {@link displayAccountPath}. */
    accountPaths?: ReadonlyMap<string, string>;
    /** The ledger's system category ids (its Uncategorized), whose chip is
     *  always neutral (lib/categoryChip.ts). Empty while accounts load.
     *  Required, so no host can leave it out and colour Uncategorized. */
    systemCategoryIds: ReadonlySet<string>;
    /**
     * The CATEGORY this register is a subtree rollup of, or null/absent when
     * it isn't one.
     *
     * Widening a parent category's register to its descendants makes every
     * row's own account vary, and nothing else on the row says which
     * descendant it is: the category column holds the OTHER side (the bank
     * account the money moved against). A row whose account isn't this one
     * therefore names itself.
     */
    rollupRootId?: string | null;
    /** Present only for split-parent rows — the expand affordance the
     *  strategy renders in its category / description slot. */
    expand?: {
        expanded: boolean;
        onToggle: () => void;
        count: number;
        groupId: string;
    };
    /** Split-parent rows only — every leg of the group, in leg order.
     *
     *  `row` on a split parent is a SYNTHESIZED representative carrying the
     *  group's net amount and final balance, so it cannot answer "which
     *  categories are in here": pairing `row.amount` with any one category
     *  would attribute the whole paycheck to it. Per-leg figures come from
     *  here and nowhere else.
     *
     *  Optional, and that is load-bearing — a required member would not
     *  compile against the investment strategy, which annotates the bare
     *  type. */
    legs?: readonly R[];
    /** The register's active category filter (any of its ids), when one is set.
     *
     *  The server filters at ENTRY level, so a category filter matches a
     *  single LEG of a split and returns the whole group. Without this the
     *  collapsed row cannot say which leg answered the filter — the
     *  complaint that put a category summary here in the first place.
     *  Optional for the same reason as `legs`. */
    filterCategoryIds?: readonly string[] | null;
}

/** Context for a strategy's `containerAttrs` — the bits a per-register
 *  container attribute might key on. `rowIndex` is the virtuoso render
 *  index (a render param, not row-derivable); the rest are row/variant
 *  facts. */
export interface RegisterRowContainerCtx {
    variant: RegisterRowVariant;
    today: Date;
    focused: boolean;
    rowIndex?: number;
    isReadOnly: boolean;
}

/** Per-register rendering strategy. The objects live in non-component
 *  modules (strategies/*RowStrategy) so they don't trip
 *  react-refresh/only-export-components. */
export interface RegisterRowStrategy<R extends RegisterRowUnion> {
    /** Grid template (BANK_COLS / INVESTMENT_REGISTER_COLS). */
    cols: string;
    /** Container layout classes that differ per register — bank uses
     *  `min-h-control-36px items-center`, investment uses `items-start py-1.5`. */
    rowClassName: string;
    /** Cursor affordance class for the container — bank rows are
     *  `cursor-pointer`, investment rows are `cursor-default`. */
    cursorClassName: string;
    /** Per-register container `data-*` / `aria-*` attributes + any extra
     *  className. These genuinely differ per register (bank emits
     *  `aria-rowindex` / `data-scheduled` / `data-needs-review`;
     *  investment emits `data-headerid` / `data-focused`), so each
     *  strategy owns its own set rather than the shared shell carrying
     *  register-specific knowledge. The shell still owns the
     *  VARIANT-universal attrs (aria-selected, data-split-parent /
     *  -expanded / -split-leg). Optional — return `{}` for none. */
    containerAttrs?(
        row: R,
        ctx: RegisterRowContainerCtx,
    ): { dataAttrs?: Record<string, string | number | boolean | undefined>; className?: string };
    /** Everything AFTER the shared lead: date ... amount ... balance,
     *  for all three variants via one internal switch. */
    renderBody(row: R, ctx: RegisterRowBodyCtx<R>): ReactNode;
}

interface RegisterRowProps<R extends RegisterRowUnion> {
    strategy: RegisterRowStrategy<R>;
    variant: RegisterRowVariant;
    /** The row to render. For split-parent the bank page synthesizes a
     *  representative row (canonical + group amount/balance); the
     *  investment register renders no split-parent. */
    row: R;
    currency: string;
    today: Date;

    focused: boolean;
    onFocus: () => void;

    // -- Selection + status (txn / split-parent only) --
    selected: boolean;
    /** Toggle this row's selection; `shiftKey` requests a range-select from the
     *  anchor (checkbox shift-click). Cmd/Ctrl-click toggles a single row. */
    onToggleSelected: (shiftKey?: boolean) => void;
    /** Accessible label for the per-row checkbox. */
    selectLabel?: string;
    /** Resolved status the badge shows in column 2. Bank passes
     *  `resolveRowStatus(...)` (may be `scheduled` / `pending`);
     *  investment passes the persisted `ReconStatus` directly. */
    status: RowStatus;
    /** The persisted reconciliation status the cycle button reports +
     *  cycles. In the cycle case this equals `status` (a non-scheduled,
     *  non-pending row), so the badge + the cycle stay in sync. */
    cycleStatus: ReconStatus;
    onCycleReconStatus: (headerId: string, current: ReconStatus) => void;
    /** Header id the status cycle operates on (canonical leg's header for
     *  split-parent rows). Required: the cycle writes to a URL built from it,
     *  and a host that left it out would send that write with an empty id. */
    statusHeaderId: string;
    /** When true the status node renders a STATIC badge (no cycle button)
     *  — bank's scheduled / pending rows. Defaults false. */
    statusStatic?: boolean;

    // -- Interaction --
    onDoubleClickEdit?: () => void;
    onContextMenu?: (anchor: { x: number; y: number }) => void;
    /** Cmd/Ctrl-click toggles selection instead of focusing (bank-txn +
     *  every investment row). Bank split-parent does NOT toggle on
     *  cmd-click — it leaves this false. */
    cmdClickToggles?: boolean;
    /** Suppress double-click-to-edit: the row's `isReadOnly` (a split line
     *  seen from its other side, an investment event's counterpart). */
    readOnly?: boolean;

    // -- Chrome --
    needsReview?: boolean;

    /** The expand affordance for a split-parent row, handed through to
     *  the strategy's `renderBody` via `ctx.expand` so the strategy can
     *  place it in its own category / description slot. The shell also
     *  derives the variant-universal `data-split-parent` / `data-expanded`
     *  attributes from it. */
    expand?: {
        expanded: boolean;
        onToggle: () => void;
        count: number;
        groupId: string;
    };

    /** Virtuoso render index — forwarded to the strategy's
     *  `containerAttrs` (bank turns it into `aria-rowindex`). */
    rowIndex?: number;
    /** The container `title`. */
    title?: string;

    /** Ledger account-id → full slash path, handed through to the
     *  strategy's `renderBody` via `ctx.accountPaths` so category chips
     *  render their full parent→child chain. */
    accountPaths?: ReadonlyMap<string, string>;
    /** The ledger's system category ids, forwarded as `ctx.systemCategoryIds`. */
    systemCategoryIds: ReadonlySet<string>;
    /** Split-parent rows only — the group's legs, forwarded as `ctx.legs`.
     *  See that member for why the `row` prop cannot stand in for them. */
    legs?: readonly R[];
    /** The active category filter ids, forwarded as `ctx.filterCategoryIds`. */
    filterCategoryIds?: readonly string[] | null;
    /** The rolled-up category's id, forwarded as `ctx.rollupRootId`. */
    rollupRootId?: string | null;
}

/**
 * The shared register-row shell. Owns the `role="row"` container, the
 * state chrome, the interaction wiring, and the lead region; delegates
 * the domain cells to `strategy.renderBody`.
 */
export function RegisterRow<R extends RegisterRowUnion>(
    props: RegisterRowProps<R>,
) {
    const {
        strategy,
        variant,
        row,
        currency,
        today,
        focused,
        onFocus,
        selected,
        onToggleSelected,
        selectLabel,
        status,
        cycleStatus,
        onCycleReconStatus,
        statusHeaderId,
        statusStatic = false,
        onDoubleClickEdit,
        onContextMenu,
        cmdClickToggles = false,
        readOnly = false,
        needsReview = false,
        rowIndex,
        title,
        expand,
        accountPaths,
        systemCategoryIds,
        legs,
        filterCategoryIds,
        rollupRootId,
    } = props;

    const isLeg = variant === 'split-leg';

    // Shared row-state chrome (ADR-0030 reuse; ADR-0021 revision). Leg
    // rows rest on the muted plane (nested), otherwise selected / focus /
    // needs-review drive the treatment.
    const { bgClass, boxShadow } = registerRowChrome(
        isLeg
            ? { focused, nested: true }
            : { focused, selected, needsReview },
    );

    const handleClick = (e: MouseEvent) => {
        if (!isLeg && cmdClickToggles && (e.metaKey || e.ctrlKey)) {
            onToggleSelected(false);
            return;
        }
        onFocus();
    };
    const handleDoubleClick = isLeg
        ? undefined
        : () => {
              if (readOnly) return;
              onDoubleClickEdit?.();
          };
    // A split line takes a menu when the host gives it one (the bank register's
    // "Show other side"); the interactions a line still lacks are the row's own.
    const handleContextMenu = onContextMenu === undefined
        ? undefined
        : (e: MouseEvent) => {
              e.preventDefault();
              onFocus();
              onContextMenu({ x: e.clientX, y: e.clientY });
          };

    // Per-register container attrs (data-* / aria-* / extra className)
    // live in the strategy — the shell stays free of register-specific
    // attribute knowledge. The shell keeps only the VARIANT-universal
    // attrs below.
    const container = strategy.containerAttrs?.(row, {
        variant,
        today,
        focused,
        rowIndex,
        isReadOnly: readOnly,
    }) ?? {};

    // Shared row-STATE treatment so the needs-review ("to be accepted"),
    // scheduled, and hidden looks are IDENTICAL across bank + investment.
    // Computed here from the row's own flags, not per strategy, so both
    // registers can't drift.
    const scheduled = status === 'scheduled';
    const isParentOrTxn = variant === 'txn' || variant === 'split-parent';
    const stateClassName = isLeg
        ? 'text-text-muted'
        : row.isHidden && isParentOrTxn
            ? 'text-text-subtle opacity-60'
            : scheduled && isParentOrTxn
                ? 'italic text-text-subtle'
                : undefined;
    const stateDataAttrs = {
        'data-scheduled': variant === 'txn' && scheduled ? true : undefined,
        'data-needs-review': variant === 'txn' ? needsReview || undefined : undefined,
        'data-hidden': variant === 'txn' && row.isHidden ? true : undefined,
    };

    const baseClassName =
        'grid gap-2 border-b border-border px-3 text-xs ' +
        strategy.cursorClassName + ' ' + strategy.rowClassName + ' ' +
        (stateClassName ? stateClassName + ' ' : '') +
        (container.className ? container.className + ' ' : '') + bgClass;

    const ctx: RegisterRowBodyCtx<R> = {
        variant,
        currency,
        today,
        isReadOnly: readOnly,
        accountPaths,
        systemCategoryIds,
        expand,
        legs,
        filterCategoryIds,
        rollupRootId,
    };

    return (
        <div
            role="row"
            aria-selected={isLeg ? undefined : selected}
            data-split-parent={
                variant === 'split-parent' ? expand?.groupId : undefined
            }
            data-expanded={
                variant === 'split-parent' ? expand?.expanded || undefined : undefined
            }
            data-split-leg={isLeg ? 'true' : undefined}
            {...stateDataAttrs}
            {...container.dataAttrs}
            style={{ gridTemplateColumns: strategy.cols, boxShadow }}
            onClick={handleClick}
            onDoubleClick={handleDoubleClick}
            onContextMenu={handleContextMenu}
            title={title}
            className={baseClassName}
        >
            {isLeg ? (
                <>
                    <span role="cell" />
                    <span role="cell" />
                </>
            ) : (
                <RegisterRowLead
                    selected={selected}
                    onToggleSelected={onToggleSelected}
                    selectLabel={selectLabel ?? ''}
                    statusNode={
                        statusStatic ? (
                            <StatusBadge status={status} />
                        ) : (
                            <button
                                type="button"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onCycleReconStatus(
                                        statusHeaderId,
                                        cycleStatus,
                                    );
                                }}
                                // Cycling two states = two quick clicks, which
                                // the browser also reports as a dblclick. Stop it
                                // bubbling to the row's onDoubleClick (→ edit), so
                                // repeat-clicking the badge cycles instead of
                                // opening the editor.
                                onDoubleClick={(e) => e.stopPropagation()}
                                title="Cycle reconciliation status"
                                className="cursor-pointer rounded-full hover:opacity-80"
                                aria-label={`Cycle reconciliation status (currently ${cycleStatus})`}
                            >
                                <StatusBadge status={status} />
                            </button>
                        )
                    }
                />
            )}
            {strategy.renderBody(row, ctx)}
        </div>
    );
}
