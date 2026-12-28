import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useParams, useSearch, type LinkOptions } from '@tanstack/react-router';
import { RotateCcw } from 'lucide-react';

import { useEffectiveLedger } from '@/components/useEffectiveLedger';
import { Button } from '@/components/ui/Button';
import { Chip } from '@/components/ui/Chip';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { MainArea } from '@/components/ui/SidebarLayout';
import { fetchAccounts, fetchSecurities, fetchTags } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useHideRail } from '@/lib/shellChrome';
import { useLedgerRole } from '@/lib/useLedgerRole';
import type { ReportKind, ReportSpec, SavedReport } from '@/types/report';

import { PhoneTextButton } from '../../home/phone/phoneParts';
import { useWindowedList } from '../../phone/useWindowedList';
import { PhoneTitleBar } from '../../register/investment/phone/PhoneControls';
import type { ReportSearch } from '../reportSpec';
import {
    activeFilterCount, amountCurrencyOf, clearAllFilters, clearFilter, filterChips, ledgerHasSeveralCurrencies,
    type SpecNames,
} from '../reportFilters';
import { RunStatus } from '../RunStatus';
import { useReportCsvItems } from '../useCsvExport';
import { useSaveReport } from '../useSaveReport';
import { useSavedReportHeader } from '../useSavedReportHeader';
import { EditDetailsSheet } from './EditDetailsSheet';
import { ReportActionsSheet, type ReportAction } from './ReportActionsSheet';
import { ReportFilterSheet } from './ReportFilterSheet';
import { ReportScrollerProvider } from './reportScroller';
import { ReportSettingsSheet } from './ReportSettingsSheet';
import {
    defaultReportName, filterSetupOf, reportSettingsRows, settingsLineOf, type SettingsContext,
} from './reportSettingsModel';
import { SaveAsSheet } from './SaveAsSheet';
import { SettingsLine } from './SettingsLine';
import { settleSheetsThen } from './settleSheets';

/** The report's exports, as the desktop's Export menu takes them (ExportMenu) less the ledger. */
export interface ReportFrameExports {
    question: string;
    table?: { fileName: string; build: () => Promise<string> | string };
    transactions?: { fileName: string; spec: ReportSpec; count?: number };
    serverCsv?: { label: string; fileName: string; fetch: () => Promise<Blob>; count?: number };
}

type Sheet = 'settings' | 'filter' | 'actions';

/** The Settings and Filter boxes: the label at the left, the caret at the right edge, regular weight. */
const BOX = 'min-w-0 flex-1 justify-between px-3 text-base font-normal';

/**
 * Whether the title bar cuts the report's name (its heading is wider than its row). Measured, not
 * guessed from the name's length, as it depends on the width and the crumb; read again when the heading
 * changes size.
 */
function useTitleCut(areaRef: { readonly current: HTMLElement | null }, title: string): boolean {
    const [cut, setCut] = useState(false);
    useLayoutEffect(() => {
        const heading = areaRef.current?.querySelector('header h1');
        if (!(heading instanceof HTMLElement)) { setCut(false); return undefined; }
        const measure = () => setCut(heading.scrollWidth > heading.clientWidth);
        measure();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const watch = new ResizeObserver(measure);
        watch.observe(heading);
        return () => watch.disconnect();
    }, [areaRef, title]);
    return cut;
}

/**
 * Every report's frame on a phone (ADR-0135): the title bar (back to the Reports list, the crumb
 * `Reports / <name>`, a 44px ⋯), the `Edited` chip with Revert when the open report differs from
 * the saved one, the saved report's description, the settings line, the Settings and Filter
 * buttons with the filters on as removable chips, the run's status, and the report's body.
 *
 * It is the desktop's `ReportHeader` and control rows over the same hooks: Edited and Revert are
 * `useSavedReportHeader`, Save and Save as are `useSaveReport`, the CSV exports are
 * `useReportCsvItems`, and what each control offers and writes is `reportSettingsModel` over the
 * desktop's own option lists. The spec lives in the URL, so every change leaves this frame as one
 * `onSpecChange(patch)` (the view's own patch, a `replace`); the frame never writes the spec by
 * itself, and a phone never marks a report Edited on its own.
 *
 * `kind` is the report's marker (absent: the aggregation). `report` is the saved report the view
 * has read, when it has one; the frame reads the same list itself otherwise. `title` is the
 * report's name when the view has a better one than the URL's name or the kind's default (a
 * report a figure opened). `back` is the report this one was opened from, when it was. `context`
 * is what only the view knows (rows to draw, a chart withheld, the loans, the series currency).
 * `exports` is what the ⋯ sheet's CSV items export; Print is never listed on a phone.
 *
 * The page scroller below the title bar is shared with the body (`reportScroller`), so a table that
 * windows its rows scrolls with the page.
 */
export function ReportFramePhone({
    kind, spec, report, onSpecChange, children, status, exports, title: given, back, context, withSettings = true,
    conversionNote,
}: {
    kind?: ReportKind;
    /**
     * The ledger's conversion note (`LedgerConversionNote`), for a report whose figures combine accounts: it
     * is drawn under the description and above the settings line, where the desktop's header draws it,
     * and not in the body under the controls.
     */
    conversionNote?: ReactNode;
    /** The spec the view runs, its defaults filled. */
    spec: ReportSpec;
    report?: SavedReport;
    onSpecChange: (patch: Partial<ReportSpec>) => void;
    children: ReactNode;
    status?: { running: boolean; failed: boolean };
    exports?: ReportFrameExports;
    title?: string;
    back?: { name: string; search: ReportSearch };
    context?: SettingsContext;
    /** False for a report whose one setting is a control of its own body (the Loan schedule's loan picker):
     *  the frame then draws no Settings button beside it. */
    withSettings?: boolean;
}) {
    useHideRail();
    // The rail is what remembers the last ledger on the desktop; it is not drawn here.
    useEffectiveLedger();
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const search = useSearch({ strict: false }) as ReportSearch;
    const header = useSavedReportHeader({ ledgerId, search, spec });
    const loaded = header.report ?? report;
    const title = given ?? search.name ?? loaded?.name ?? defaultReportName(kind);

    // The title bar cuts a name longer than its row; the full name is then the first line under it.
    const areaRef = useRef<HTMLDivElement>(null);
    const titleCut = useTitleCut(areaRef, title);

    // The page's scroller, as state so a body that windows against it draws once it exists.
    const { scrollParent, scrollRef } = useWindowedList();
    const [sheet, setSheet] = useState<Sheet | null>(null);
    const [editing, setEditing] = useState(false);

    // A save that lands closes the sheet that made it (Save as), which gives its history entry
    // back after the render; the address is written once that has arrived.
    const save = useSaveReport({
        ledgerId,
        spec,
        savedId: search.saved,
        savedName: search.name,
        onSaved: (saved) => settleSheetsThen(() => header.onSaved(saved)),
    });
    const csv = useReportCsvItems({
        ledgerId,
        question: exports?.question ?? '',
        table: exports?.table,
        transactions: exports?.transactions,
        serverCsv: exports?.serverCsv,
        open: sheet === 'actions',
    });

    // What the filters name, and the currency an amount bound is in: the reads the desktop's
    // views make, under the keys they share.
    const setup = filterSetupOf(kind);
    const accountsQuery = useQuery({
        queryKey: ['accounts', ledgerId, { includeInactive: true }],
        queryFn: () => fetchAccounts(ledgerId, { includeInactive: true }),
    });
    const tagsQuery = useQuery({
        queryKey: ['tags', ledgerId],
        queryFn: () => fetchTags(ledgerId),
        enabled: (spec.tagIds?.length ?? 0) > 0,
    });
    const namesSecurities = setup?.fields?.includes('securities') === true;
    const securitiesQuery = useQuery({
        queryKey: ['securities', ledgerId],
        queryFn: () => fetchSecurities(ledgerId),
        enabled: namesSecurities && (spec.securityIds?.length ?? 0) > 0,
    });
    const { ledger, canEdit } = useLedgerRole(ledgerId);
    const reporting = ledger?.currencyCode;
    const accounts = accountsQuery.data;
    const amountCurrency = amountCurrencyOf(reporting, accounts);
    const names: SpecNames = {
        accounts,
        tags: tagsQuery.data,
        ...(namesSecurities ? { securities: securitiesQuery.data } : {}),
        amountCurrency,
    };

    // A report whose one setting is a control of its own body (the Loan schedule's loan picker) and that has no
    // filters draws no Settings or Filter row; its body then follows the settings line closely.
    const hasControls = withSettings || setup !== null;
    const rows = reportSettingsRows(kind, spec, context);
    const line = settingsLineOf(rows);
    const count = activeFilterCount(spec);
    const chips = filterChips(spec, names);

    const reports: LinkOptions = { to: '/ledgers/$ledgerId/reports', params: { ledgerId } };
    const backLink: LinkOptions | undefined = back === undefined ? undefined : {
        to: '/ledgers/$ledgerId/reports/view', params: { ledgerId }, search: back.search,
    } as LinkOptions;

    const close = () => setSheet(null);
    const apply = (patch: Partial<ReportSpec>) => {
        setSheet(null);
        if (Object.keys(patch).length > 0) onSpecChange(patch);
    };

    const actions: ReportAction[] = [
        ...(header.edited && loaded !== undefined ? [{ id: 'revert', label: 'Revert', run: header.revert }] : []),
        // Only for the owner of the loaded report, as the desktop offers it; a press while a save is
        // out starts no second one.
        ...(save.canOverwrite
            ? [{ id: 'save', label: save.updating ? 'Saving…' : 'Save', run: () => { if (!save.busy) save.save(); } }]
            : []),
        { id: 'save-as', label: 'Save as…', run: save.openSaveAs },
        ...(header.mine && loaded !== undefined
            ? [{ id: 'details', label: 'Edit details…', run: () => setEditing(true) }]
            : []),
        ...csv.items.map((item) => ({ id: item.id, label: item.label, hint: item.hint, run: item.run })),
    ];

    return (
        <MainArea ref={areaRef}>
            <PhoneTitleBar
                ledgerId={ledgerId}
                ledgerName={null}
                accountName={title}
                trail={[
                    { label: 'Reports', to: reports },
                    ...(back !== undefined && backLink !== undefined ? [{ label: back.name, to: backLink }] : []),
                ]}
                backTo={backLink ?? reports}
                keepTrail
                onMore={() => setSheet('actions')}
            />
            <div className="relative min-h-0 flex-1">
                <div ref={scrollRef} className="absolute inset-0 overflow-y-auto focus-visible:outline-none">
                    <div className={cn('flex flex-col gap-2 px-4 pt-3', hasControls ? 'pb-3' : 'pb-1.5')}>
                        {titleCut ? (
                            // The bar's heading says the name to a screen reader; this line is for the eye.
                            <p data-full-title aria-hidden className="break-words text-[1.0625rem] font-semibold text-text">{title}</p>
                        ) : null}
                        {header.edited && loaded !== undefined ? (
                            <div className="flex items-center gap-2">
                                <Chip variant="warn">Edited</Chip>
                                <PhoneTextButton textSize="note" onClick={header.revert}>
                                    <RotateCcw aria-hidden className="mr-1 size-icon-sm" />
                                    Revert
                                </PhoneTextButton>
                            </div>
                        ) : null}
                        {loaded?.description ? <p className="text-sm text-text">{loaded.description}</p> : null}
                        {conversionNote}
                        <SettingsLine text={line} />
                        {hasControls ? (
                            <div className="flex gap-3">
                                {withSettings ? (
                                    <Button
                                        variant="secondary"
                                        size="lg"
                                        className={BOX}
                                        aria-haspopup="dialog"
                                        onClick={() => setSheet('settings')}
                                    >
                                        Settings
                                        <span aria-hidden className="text-xs">▾</span>
                                    </Button>
                                ) : null}
                                {setup !== null ? (
                                    <Button
                                        variant="secondary"
                                        size="lg"
                                        className={cn(
                                            BOX,
                                            count > 0 && 'border-accent bg-accent-soft text-accent hover:bg-accent-soft',
                                        )}
                                        aria-haspopup="dialog"
                                        aria-label={count > 0 ? `Filter, ${count} on` : 'Filter'}
                                        onClick={() => setSheet('filter')}
                                    >
                                        Filter{count > 0 ? ` · ${count}` : ''}
                                        <span aria-hidden className="text-xs">▾</span>
                                    </Button>
                                ) : null}
                            </div>
                        ) : null}
                        {chips.length > 0 ? (
                            <div className="flex flex-wrap items-center gap-x-1.5">
                                {chips.map((chip) => (
                                    <button
                                        key={chip.dim}
                                        type="button"
                                        title="Remove filter"
                                        onClick={() => onSpecChange(clearFilter(chip.dim))}
                                        // The button is the 44px target; the chip drawn in it is 28px tall.
                                        className="group inline-flex min-h-control-44px min-w-0 items-center focus-visible:outline-none"
                                    >
                                        <span
                                            className={cn(
                                                // 13px, the note size, so two chips and Clear all share a row where the width allows.
                                                'inline-flex h-control-28px min-w-0 items-center gap-1.5 rounded border border-accent bg-accent-soft px-2 text-[0.8125rem] text-accent',
                                                'group-focus-visible:ring-2 group-focus-visible:ring-accent',
                                            )}
                                        >
                                            <span className="min-w-0 truncate">{chip.label}</span>
                                            <span aria-hidden>✕</span>
                                        </span>
                                    </button>
                                ))}
                                <PhoneTextButton
                                    textSize="note"
                                    className="px-1.5 font-normal text-text-muted underline"
                                    onClick={() => onSpecChange(clearAllFilters())}
                                >
                                    Clear all
                                </PhoneTextButton>
                            </div>
                        ) : null}
                        {csv.failure !== null ? (
                            <p role="alert" className={cn('text-state-danger', PHONE_FIELD_TEXT.note)}>{csv.failure}</p>
                        ) : null}
                        {!save.naming && save.error !== undefined ? (
                            <p role="alert" className={cn('text-state-danger', PHONE_FIELD_TEXT.note)}>{save.error.message}</p>
                        ) : null}
                        {/* Running, and then ready, in one polite region (RunStatus). */}
                        <RunStatus running={status?.running ?? false} failed={status?.failed ?? false} />
                    </div>
                    <ReportScrollerProvider value={scrollParent}>{children}</ReportScrollerProvider>
                </div>
            </div>

            {sheet === 'settings' ? (
                <ReportSettingsSheet
                    ledgerId={ledgerId}
                    kind={kind}
                    spec={spec}
                    context={context}
                    canEdit={canEdit}
                    onApply={apply}
                    onClose={close}
                />
            ) : null}
            {sheet === 'filter' && setup !== null ? (
                <ReportFilterSheet
                    ledgerId={ledgerId}
                    spec={spec}
                    accounts={accounts}
                    fields={setup.fields}
                    accountScope={setup.accountScope}
                    amountCurrency={amountCurrency}
                    severalCurrencies={ledgerHasSeveralCurrencies(reporting, accounts)}
                    onApply={apply}
                    onClose={close}
                />
            ) : null}
            {sheet === 'actions' ? <ReportActionsSheet title={title} actions={actions} onClose={close} /> : null}
            {save.naming ? <SaveAsSheet save={save} /> : null}
            {editing && loaded !== undefined ? (
                <EditDetailsSheet
                    ledgerId={ledgerId}
                    report={loaded}
                    onClose={() => setEditing(false)}
                    // The rename reaches the address once the sheet has given its history entry back.
                    onSaved={(renamed) => {
                        setEditing(false);
                        settleSheetsThen(() => header.onRenamed(renamed));
                    }}
                />
            ) : null}
        </MainArea>
    );
}
