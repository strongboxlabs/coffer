import { useId, useMemo, useState, type RefObject } from 'react';
import { Link, useParams } from '@tanstack/react-router';

import { ApiError } from '@/lib/api';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { Input } from '@/components/ui/Input';
import { Panel, PanelBody, PanelHead } from '@/components/ui/Panel';
import { PendingLabel } from '@/components/ui/PendingLabel';
import { PendingScope } from '@/components/ui/pending';
import { cn } from '@/lib/cn';
import { formatLedgerDateTime } from '@/lib/dates';
import { errorMessage } from '@/lib/errorMessage';
import { useLayoutHold } from '@/lib/layoutMode';

import { KeyValueRow } from '../../phone/KeyValueRow';
import { SearchableChoiceSheet } from '../../phone/SearchableChoiceSheet';
import { currencyChoiceGroups } from '../../phone/searchableChoices';
import { PickerRow } from '../../register/investment/phone/editor/PickerRow';
import { useGeneralSettings, type GeneralStripTarget } from '../useGeneralSettings';
import { useReportingCurrency } from '../useReportingCurrency';
import { SettingRow } from '../../phone/SettingRow';
import { ConsistencyReportPhone, NotRepairedCard } from './ConsistencyReportPhone';

const NOTE = PHONE_FIELD_TEXT.note;

/**
 * Where the arrival check leaves the address once it has run. A phone's General is a section reached
 * by its `tab`, so stripping to nothing would land the reader on the index and unmount the report the
 * check just drew (ADR-0135, the section routes); the desktop strips to nothing
 * because its General is the default tab. A module constant, so the hook reads one object.
 */
const KEEP_GENERAL: GeneralStripTarget = { tab: 'general' };

/** What the reporting currency is and what changing it does (the words are the desktop's, ADR-0114 D7, D9, D12). */
function CurrencyHelp({ id }: { id?: string }) {
    return (
        <div id={id} className={cn('space-y-2 text-text-muted', NOTE)}>
            <p>
                Totals that combine accounts are shown in this currency: net worth, the
                Overview, category and payee totals, budget totals, report totals, and the
                ledger totals AI connectors read. Each account&apos;s own figures stay in that
                account&apos;s currency: its register, its balance, and its own line in
                Returns. A holding priced in another currency is valued in its account&apos;s
                currency.
            </p>
            <p>
                A combined total is converted at the rate for the day it describes: a
                balance at that day&apos;s rate, a transaction at its date, today&apos;s value at
                the latest rate. Where a rate for that day is missing, the total is left
                blank and says which pair and day. Changing the currency rewrites nothing:
                every figure is read again in the new one.
            </p>
        </div>
    );
}

/**
 * Settings, General on a phone (ADR-0135): the desktop panel's other drawing over the same
 * hooks. `useGeneralSettings` holds the rename, the check and repair, the drift notice, the arrival
 * check and the delete; `useReportingCurrency` the currency; `settingsModel` the words and link targets
 * of the report. None of their reads or writes is copied here.
 *
 * What it draws: Ledger name (an owner's 48px field and Rename; everyone else reads the name),
 * Reporting currency (an owner's picker row that opens the searchable currency sheet, and Change
 * currency; everyone else reads it as a row), Maintenance (the drift banner, Check consistency, and the
 * report as cards, with every Repair in one pending group with the check, as on the desktop), and for
 * the owner a Danger zone whose Delete ledger asks for the ledger's name in a sheet. A viewer reads the
 * report and has no Repair.
 *
 * The layout is held while a rename or a currency pick is waiting to be saved, or its save is in
 * flight, so a window that changes under the reader never swaps the page and drops what was typed.
 */
export function GeneralPhone() {
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const general = useGeneralSettings(ledgerId, { stripTarget: KEEP_GENERAL });
    const currency = useReportingCurrency(ledgerId);
    const {
        ledger, isOwner, canEdit,
        name, setName, trimmedName, nameChanged, nameRef,
        renameMutation, renameError,
        confirmingDelete, setConfirmingDelete, deleteMutation, deleteError,
        report, unreportedRepair, unreportedLabel, notRepaired, unresolvedDrift,
        consistencyMutation, repairMutation,
        checkButtonRef, reportHandOff,
    } = general;
    const nameId = useId();
    const currencyHelpId = useId();
    const currencyRowId = useId();
    // A change that lands leaves Change currency with nothing to send, which disables it under focus;
    // focus goes to the picker row it waits on (ADR-0023 §L), found by its id as PickerRow draws it.
    const currencyRow = useMemo<RefObject<HTMLElement | null>>(
        () => ({ get current() { return document.getElementById(currencyRowId); } }),
        [currencyRowId],
    );
    const [pickingCurrency, setPickingCurrency] = useState(false);

    useLayoutHold(nameChanged || currency.canChange || renameMutation.isPending || currency.mutation.isPending);

    return (
        <div className="space-y-4">
            <header className="space-y-1">
                <h2 className="text-base font-semibold">General</h2>
                <p className="text-sm text-text-muted">
                    {isOwner
                        ? 'Ledger identity, reporting currency, maintenance, and the danger zone.'
                        : 'Ledger identity, reporting currency, and maintenance.'}
                </p>
            </header>

            <Panel>
                <PanelHead>
                    <span className="font-medium">Ledger name</span>
                </PanelHead>
                {isOwner ? (
                    <PanelBody className="space-y-3">
                        <SettingRow label="Name" htmlFor={nameId}>
                            <Input
                                ref={nameRef}
                                id={nameId}
                                value={name}
                                pending={renameMutation.isPending}
                                onChange={(e) => setName(e.target.value)}
                            />
                        </SettingRow>
                        {renameError ? (
                            <p role="alert" className={cn('text-state-danger', NOTE)}>{renameError}</p>
                        ) : null}
                        <p className={cn('text-text-subtle', NOTE)}>Only an owner can rename this ledger.</p>
                        <Button
                            type="button"
                            variant="secondary"
                            size="touch"
                            className="w-full"
                            disabled={trimmedName.length === 0 || !nameChanged}
                            pending={renameMutation.isPending}
                            fallbackFocusRef={nameRef}
                            onClick={general.rename}
                            pendingLabel="Saving…"
                        >
                            Rename
                        </Button>
                    </PanelBody>
                ) : (
                    // The name, read: nothing to change it with.
                    <PanelBody>
                        <p className="text-base" data-ledger-name>{ledger?.name ?? ''}</p>
                    </PanelBody>
                )}
            </Panel>

            <Panel>
                <PanelHead>
                    <span className="font-medium">Reporting currency</span>
                </PanelHead>
                {isOwner ? (
                    <PanelBody className="space-y-3">
                        <PickerRow
                            id={currencyRowId}
                            label="Currency"
                            value={currency.value}
                            placeholder=""
                            pending={currency.mutation.isPending}
                            describedBy={currencyHelpId}
                            onOpen={() => setPickingCurrency(true)}
                        />
                        <CurrencyHelp id={currencyHelpId} />
                        {currency.error !== null ? (
                            <p role="alert" className={cn('text-state-danger', NOTE)}>{currency.error}</p>
                        ) : null}
                        <p className={cn('text-text-subtle', NOTE)}>Only an owner can change the reporting currency.</p>
                        <Button
                            type="button"
                            variant="secondary"
                            size="touch"
                            className="w-full"
                            disabled={!currency.canChange}
                            pending={currency.mutation.isPending}
                            fallbackFocusRef={currencyRow}
                            onClick={currency.change}
                            pendingLabel="Saving…"
                        >
                            Change currency
                        </Button>
                    </PanelBody>
                ) : (
                    // The currency, read: nothing to change it with.
                    <PanelBody className="space-y-3">
                        <KeyValueRow label="Currency">
                            <span data-reporting-currency>{currency.stored}</span>
                        </KeyValueRow>
                        <CurrencyHelp />
                        <p className={cn('text-text-subtle', NOTE)}>Only an owner can change the reporting currency.</p>
                    </PanelBody>
                )}
            </Panel>

            <Panel>
                <PanelHead>
                    <span className="font-medium">Maintenance</span>
                </PanelHead>
                <PanelBody className="space-y-3">
                    {/* Check consistency and every Repair exclude each other: a check that began while a
                        repair rewrote would read the ledger partway through the rewrite. One group, so a
                        press of either holds the other from the press (pending.ts). */}
                    <PendingScope>
                        {/* Only while unresolved: repeating a finding the log has since called healthy would
                            train the reader to dismiss the banner. */}
                        {unresolvedDrift ? (
                            <div
                                role="status"
                                className="rounded border border-state-warning/40 bg-state-warning-soft p-3 text-sm text-state-warning"
                            >
                                <p className="font-medium">
                                    A consistency check reported drift on{' '}
                                    <time dateTime={unresolvedDrift.occurredAt}>
                                        {formatLedgerDateTime(unresolvedDrift.occurredAt)}
                                    </time>
                                    , and nothing has reported it healthy since.
                                </p>
                                <p className={cn('mt-1', NOTE)}>
                                    {unresolvedDrift.summary} Run the check to see which
                                    figures disagree{canEdit ? ' — each one it names can be repaired from here' : ''}.
                                </p>
                            </div>
                        ) : null}
                        <p className={cn('text-text-muted', NOTE)}>
                            Compare every stored figure with what it is derived
                            from: the running balances, holdings and cost basis,
                            realized gains, posting counts, prices from trades and
                            memos and tags shown against the transactions, each
                            brokerage&apos;s holdings currency against the
                            brokerage&apos;s own, and the currency of each fetched
                            price against the one Yahoo Finance names; and look for
                            the reminder auto-post job wherever a reminder is set to
                            auto-post. It reports what disagrees and changes no
                            figure; the Overview shows what it found.
                        </p>
                        {/* It waits on a repair in flight too, as every Repair waits on the one in flight;
                            Checking… is its own check's. */}
                        <Button
                            ref={checkButtonRef}
                            type="button"
                            variant="secondary"
                            size="touch"
                            className="w-full"
                            onClick={general.check}
                            pending={consistencyMutation.isPending || repairMutation.isPending}
                        >
                            <PendingLabel
                                pending={consistencyMutation.isPending}
                                label="Check consistency"
                                pendingLabel="Checking…"
                            />
                        </Button>
                        {consistencyMutation.isError ? (
                            <p role="alert" className="text-sm text-state-danger">
                                {errorMessage(consistencyMutation.error, 'Could not check consistency.')}
                            </p>
                        ) : null}
                        {report ? (
                            <ConsistencyReportPhone
                                ledgerId={ledgerId}
                                report={report}
                                canEdit={canEdit}
                                onRepair={general.repair}
                                repairing={general.repairing}
                                containerRef={reportHandOff}
                                checkRef={checkButtonRef}
                            />
                        ) : null}
                        {notRepaired !== null ? (
                            <NotRepairedCard ledgerId={ledgerId} notRepaired={notRepaired} />
                        ) : null}
                        {unreportedRepair !== null ? (
                            <p role="status" className="text-sm text-text-muted">
                                {unreportedRepair.outcome === 'unchecked' ? (
                                    <>
                                        Repaired {unreportedLabel}.
                                        The check after the repair did not finish, so what still
                                        disagrees is not known until the ledger is checked again.
                                    </>
                                ) : unreportedRepair.outcome === 'failed' ? (
                                    <>
                                        The repair of {unreportedLabel.toLowerCase()} did not
                                        finish, and part of it may stand. Check consistency
                                        shows what still disagrees.
                                    </>
                                ) : (
                                    <>
                                        No answer came back from the repair of{' '}
                                        {unreportedLabel.toLowerCase()}. It may still be running,
                                        and it is recorded when it finishes. Check consistency
                                        shows where things stand.
                                    </>
                                )}
                            </p>
                        ) : null}
                        {/* A check in flight has taken away the report or the status this error stood beside,
                            so the error goes in the render that draws Checking…. */}
                        {repairMutation.isError && !consistencyMutation.isPending ? (
                            <p role="alert" className="text-sm text-state-danger">
                                {repairMutation.error instanceof ApiError
                                    && repairMutation.error.code === 'consistency-repair-needs-yahoo' ? (
                                    <>
                                        This repair asks Yahoo Finance for each security&apos;s
                                        currency, and Yahoo Finance is off for you on this ledger.
                                        Nothing was changed. Turn it on in{' '}
                                        <Link
                                            to="/ledgers/$ledgerId/settings"
                                            params={{ ledgerId }}
                                            search={{ tab: 'quotes' }}
                                            className="font-medium underline underline-offset-2 hover:opacity-80"
                                        >
                                            Quotes
                                        </Link>
                                        , then repair again.
                                    </>
                                ) : (
                                    errorMessage(repairMutation.error, 'Could not repair.')
                                )}
                            </p>
                        ) : null}
                    </PendingScope>
                </PanelBody>
            </Panel>

            {isOwner ? (
                <Panel className="border-state-danger/30">
                    <PanelHead>
                        <span className="font-medium text-state-danger">Danger zone</span>
                    </PanelHead>
                    <PanelBody className="space-y-3">
                        <div className="min-w-0">
                            <p className="text-base font-medium">Delete this ledger</p>
                            <p className={cn('mt-0.5 text-text-subtle', NOTE)}>
                                Permanently removes the ledger and{' '}
                                <strong>all</strong> its accounts, transactions,
                                securities, backups, and history. This can't be
                                undone.
                            </p>
                        </div>
                        <Button
                            type="button"
                            variant="danger"
                            size="touch"
                            className="w-full"
                            pending={deleteMutation.isPending}
                            onClick={() => setConfirmingDelete(true)}
                        >
                            Delete ledger
                        </Button>
                    </PanelBody>
                </Panel>
            ) : null}

            {pickingCurrency ? (
                <SearchableChoiceSheet
                    title="Currency"
                    groups={currencyChoiceGroups(currency.value)}
                    value={currency.value}
                    onPick={(code) => {
                        currency.setPicked(code);
                        setPickingCurrency(false);
                    }}
                    onClose={() => setPickingCurrency(false)}
                />
            ) : null}

            <ConfirmDialog
                open={confirmingDelete}
                placement="sheet"
                title="Delete this ledger?"
                variant="danger"
                confirmLabel="Delete ledger"
                requireTypedConfirmation={ledger?.name}
                isConfirming={deleteMutation.isPending}
                body={
                    <>
                        This permanently deletes{' '}
                        <span className="font-medium text-text">{ledger?.name}</span>{' '}
                        and everything in it — accounts, transactions, securities,
                        snapshots, and backups. It cannot be undone.
                        {/* The sheet covers the page, so a refusal is said here, where the reader is looking. */}
                        {deleteError ? (
                            <span role="alert" className="mt-2 block text-state-danger">{deleteError}</span>
                        ) : null}
                    </>
                }
                onConfirm={() => deleteMutation.mutate()}
                onCancel={() => setConfirmingDelete(false)}
            />
        </div>
    );
}
