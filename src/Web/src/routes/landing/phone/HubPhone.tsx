import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { AlertTriangle, Building2, FileUp, FlaskConical, Plus } from 'lucide-react';

import { AttentionCount } from '@/components/AttentionDot';
import { Button } from '@/components/ui/Button';
import { MainArea } from '@/components/ui/SidebarLayout';
import { Panel, PanelBody, PanelHead } from '@/components/ui/Panel';
import { usePendingButtonProps } from '@/components/ui/pending';
import { fetchVisibleLedgers } from '@/lib/api';
import { useHideRail } from '@/lib/shellChrome';
import type { LedgerSummary } from '@/lib/types';
import { useLedgerAttention } from '@/lib/useLedgerAttention';

import { GoToMenu } from '../../ledgers/phone/GoToMenu';
import { PhoneTitleBar } from '../../ledgers/register/investment/phone/PhoneControls';
import { DemoBuildRow } from '../DemoBuildRow';
import { demoExamplesMissingText, type DemoRow } from '../demoBuild';
import { useCreateLedger } from '../useCreateLedger';
import { useDemoBuild } from '../useDemoBuild';
import { NewLedgerSheet } from './NewLedgerSheet';

/** A ledger's 56px row: the desktop's row (icon, name, attention count, role) at the phone's height. */
const ROW_LINK =
    'flex min-h-fixed-56px items-center justify-between gap-3 px-4 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent active:bg-surface-hover';
const ROLE = 'flex-none text-[0.6875rem] font-medium uppercase tracking-wider text-text-subtle';
/**
 * The setup chooser's card treatment, for the empty hub's two choices stacked (ADR-0135, the hub), plus
 * the pending look a raw button maps for itself (pending.ts): the Demo card waits on the start request
 * as the header button does.
 */
const CHOICE =
    'w-full min-h-control-44px rounded border border-border bg-surface px-4 py-3 text-left transition active:bg-surface-hover aria-disabled:cursor-default aria-disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';

/**
 * Manage ledgers on a phone (ADR-0135, the hub): `/`, the first screen after sign-in, with the desktop
 * page's data and words in the phone's shape. The title bar is the Menu button (the Go to sheet,
 * where the ledger picker reads "Manage ledgers" with no ledger) and "Manage ledgers"; the rail is hidden.
 *
 * Under it: the desktop's subtitle in the phone's wording ("Tap" for "Click"), then Import from
 * Moneydance, Demo ledger and New ledger stacked as full-width 48px secondary buttons with their icons;
 * the Demo refusal alert; and the list, a count heading over one 56px row per ledger (the building icon,
 * the name, the attention count with the ledger as its context, the role in caps), a Demo ledger whose
 * examples were not all added saying so under its row at 13px, and the Demo build rows after the ledgers
 * (Preparing with its bar; Failed or Interrupted with Try again at 48px). An empty hub draws the two
 * desktop cards stacked; a failed read draws the desktop's panel.
 *
 * Every read and the Demo build are the desktop page's (`useDemoBuild`, the `['ledgers']` query,
 * `useLedgerAttention`), and New ledger is `useCreateLedger` drawn as a sheet (`NewLedgerSheet`), so
 * the requests are the ones the desktop sends.
 */
export function HubPhone() {
    useHideRail();
    const navigate = useNavigate();
    const pendingProps = usePendingButtonProps();
    const ledgersQuery = useQuery({
        queryKey: ['ledgers'],
        queryFn: fetchVisibleLedgers,
    });
    const demo = useDemoBuild(ledgersQuery);
    const create = useCreateLedger();

    // A Demo still adding its examples is listed once, as its preparing row.
    const listed = ledgersQuery.data?.filter((l) => l.id !== demo.hiddenLedgerId) ?? [];

    return (
        <MainArea>
            <PhoneTitleBar
                accountName="Manage ledgers"
                leading={<GoToMenu />}
                onSelect={null}
                onMore={null}
            />
            <div className="relative min-h-0 flex-1">
                <div
                    role="region"
                    aria-label="Manage ledgers"
                    tabIndex={-1}
                    className="absolute inset-0 overflow-y-auto focus-visible:outline-none"
                >
                    <div className="space-y-3 px-4 pt-3">
                        <p className="text-[0.8125rem] leading-[1.3] text-text-muted">
                            Every book you have access to. Tap into one to see its accounts.
                        </p>
                        <div className="flex flex-col gap-2">
                            <Button
                                type="button"
                                variant="secondary"
                                size="touch"
                                className="w-full"
                                onClick={() => navigate({ to: '/imports/moneydance' })}
                            >
                                <FileUp className="mr-1 size-icon-md" aria-hidden />
                                Import from Moneydance
                            </Button>
                            <Button
                                type="button"
                                variant="secondary"
                                size="touch"
                                className="w-full"
                                pending={demo.pending}
                                onClick={demo.start}
                            >
                                <FlaskConical className="mr-1 size-icon-md" aria-hidden />
                                Demo ledger
                            </Button>
                            <Button
                                type="button"
                                variant="secondary"
                                size="touch"
                                className="w-full"
                                onClick={() => create.open()}
                            >
                                <Plus className="mr-1 size-icon-md" aria-hidden />
                                New ledger
                            </Button>
                        </div>

                        {/* A Demo refusal that named no build (another import is running): no row, because no
                            Demo was reserved (ADR-0115 D9). */}
                        {demo.alert !== null ? (
                            <p role="alert" className="flex items-start gap-2 text-sm text-state-danger">
                                <AlertTriangle className="size-icon-lg flex-none" aria-hidden />
                                {demo.alert}
                            </p>
                        ) : null}

                        {ledgersQuery.isPending ? (
                            <p className="text-sm text-text-subtle">Loading…</p>
                        ) : ledgersQuery.isError ? (
                            <Panel className="border-state-danger/40 bg-state-danger-soft">
                                <PanelBody className="px-3 py-3">
                                    <p role="alert" className="text-base text-state-danger">
                                        Could not load your ledgers. Try reloading Coffer.
                                    </p>
                                </PanelBody>
                            </Panel>
                        ) : listed.length === 0 && demo.rows.length === 0 ? (
                            // The desktop's empty panel in the phone's measure: less padding, a title and a
                            // subtitle one step up and one step down from the desktop's text-sm pair.
                            <Panel className="border-dashed">
                                <PanelBody className="py-6 text-center">
                                    <p className="text-base font-medium text-text">You don't have any ledgers yet.</p>
                                    <p className="mt-1 text-[0.8125rem] text-text-muted">
                                        Start your own, or add a Demo to look around first.
                                    </p>
                                    <div className="mt-3 flex justify-center">
                                        <div className="flex w-full flex-col gap-3">
                                            <button type="button" onClick={() => create.open()} className={CHOICE}>
                                                <span className="flex items-center gap-2 text-base font-medium text-text">
                                                    <Plus className="size-icon-md text-accent" aria-hidden />
                                                    New ledger
                                                </span>
                                                <span className="mt-1 block text-[0.8125rem] leading-[1.3] text-text-muted">
                                                    An empty ledger for your own books, with the default categories.
                                                </span>
                                            </button>
                                            <button
                                                type="button"
                                                {...pendingProps(demo.pending, demo.start)}
                                                className={CHOICE}
                                            >
                                                <span className="flex items-center gap-2 text-base font-medium text-text">
                                                    <FlaskConical className="size-icon-md text-accent" aria-hidden />
                                                    Add a Demo ledger
                                                </span>
                                                <span className="mt-1 block text-[0.8125rem] leading-[1.3] text-text-muted">
                                                    Five years of made-up household history, ending today. Safe to explore and delete.
                                                </span>
                                            </button>
                                        </div>
                                    </div>
                                </PanelBody>
                            </Panel>
                        ) : (
                            <HubLedgerList
                                ledgers={listed}
                                demoRows={demo.rows}
                                onRetry={demo.retry}
                                retryPending={demo.pending}
                            />
                        )}
                    </div>
                    <div className="pb-safe pt-6" aria-hidden />
                </div>
            </div>

            {create.creating ? <NewLedgerSheet create={create} /> : null}
        </MainArea>
    );
}

/** The count heading over the ledger rows and the Demo build rows, as the desktop's panel draws them. */
function HubLedgerList({
    ledgers,
    demoRows,
    onRetry,
    retryPending,
}: {
    ledgers: readonly LedgerSummary[];
    demoRows: readonly DemoRow[];
    onRetry: () => void;
    retryPending: boolean;
}) {
    // The one screen that shows every ledger at once, so it is where "which of these needs me" is
    // answerable at a glance instead of by opening each one (FU-049).
    const attention = useLedgerAttention();

    // The count is of ledgers that can be opened: a Demo still building, or one that failed or was
    // interrupted, is not one yet.
    return (
        <Panel>
            <PanelHead>
                <h2 className="text-sm font-semibold">{ledgers.length} ledger{ledgers.length === 1 ? '' : 's'}</h2>
            </PanelHead>
            <ul aria-label="Ledgers" className="divide-y divide-border">
                {ledgers.map((ledger) => {
                    const missing = ledger.demoExamplesMissing ?? [];
                    return (
                        <li key={ledger.id}>
                            <Link
                                to="/ledgers/$ledgerId"
                                params={{ ledgerId: ledger.id }}
                                className={missing.length > 0 ? `${ROW_LINK} flex-wrap` : ROW_LINK}
                            >
                                <span className="flex min-w-0 items-center gap-2">
                                    <Building2 className="size-icon-md flex-none text-text-muted" aria-hidden />
                                    <span className="min-w-0 break-words text-base font-medium text-text">
                                        {ledger.name}
                                    </span>
                                </span>
                                <span className="flex flex-none items-center gap-3">
                                    {/* With its count, unlike the rail's aggregate: here the number is
                                        actionable, because it belongs to one named ledger the reader can open. */}
                                    <AttentionCount
                                        severity={attention.severityFor(ledger.id)}
                                        count={attention.countFor(ledger.id)}
                                        context={ledger.name}
                                    />
                                    <span className={ROLE}>{ledger.role}</span>
                                </span>
                                {/* A Demo whose history imported but whose examples were not all added
                                    (ADR-0115 D9): a real ledger that opens as any other, saying what it
                                    lacks, under its row and inside its link as the desktop draws it. */}
                                {missing.length > 0 ? (
                                    <span
                                        role="status"
                                        className="flex w-full items-start gap-2 pb-1 text-[0.8125rem] leading-[1.3] text-state-warning"
                                    >
                                        <AlertTriangle className="size-icon-lg flex-none" aria-hidden />
                                        {demoExamplesMissingText(missing)}
                                    </span>
                                ) : null}
                            </Link>
                        </li>
                    );
                })}
                {demoRows.map((row) => (
                    <DemoBuildRow key={row.key} row={row} onRetry={onRetry} retryPending={retryPending} size="touch" />
                ))}
            </ul>
        </Panel>
    );
}
