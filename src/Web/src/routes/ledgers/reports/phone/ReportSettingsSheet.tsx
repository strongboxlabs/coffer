import { useState } from 'react';

import { ActionFooter } from '@/components/ui/ActionFooter';
import { cn } from '@/lib/cn';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import type { ReportKind, ReportSpec } from '@/types/report';

import { PhoneChoiceSheet } from '../../home/phone/PhoneChoiceSheet';
import { leaveSheetsThen } from '../../phone/GoToLeave';
import { PhoneFieldScope } from '../../phone/PhoneFieldScope';
import { SwitchRow } from '../../phone/SwitchRow';
import { PickerRow } from '../../register/investment/phone/editor/PickerRow';
import { PhoneSheet } from '../../register/investment/phone/PhoneSheet';
import { useBenchmarkChoices } from '../benchmarkModel';
import { opensAtInception } from '../rangeModel';
import { AsOfSheet } from './AsOfSheet';
import { BenchmarkSheet } from './BenchmarkSheet';
import { KindsSheet } from './KindsSheet';
import { RangeSheet } from './RangeSheet';
import { reportSettingsRows, type ChoiceRow, type SettingsContext } from './reportSettingsModel';
import { useStagedSpec } from './useStagedSpec';

/**
 * The report's Settings as a tall sheet (ADR-0135): a picker row per control
 * of the kind, in the desktop's order (reportSettingsModel), each opening the sheet that
 * chooses it. Nothing here reaches the report. A choice changes a DRAFT (useStagedSpec) that
 * the rows read, so a range that cannot take Day turns Day off in the Period row at once; Done
 * hands the difference to `onApply` once, after the sheets' history entries are given back
 * (leaveSheetsThen), so the one `replace` it makes is not undone by the Back that closes them.
 * Close, Back and Escape discard the draft.
 */
export function ReportSettingsSheet({ ledgerId, kind, spec, context, canEdit, onApply, onClose }: {
    ledgerId: string;
    kind: ReportKind | undefined;
    /** The spec in force: the draft starts as this. */
    spec: ReportSpec;
    context?: SettingsContext;
    /** Whether the reader can manage the ledger's benchmarks (the empty list's pointer says who can). */
    canEdit: boolean;
    /** Done: what differs from `spec`, once. Empty when nothing changed. */
    onApply: (patch: Partial<ReportSpec>) => void;
    onClose: () => void;
}) {
    const staged = useStagedSpec(spec);
    const { draft } = staged;
    const [open, setOpen] = useState<string | null>(null);
    const rows = reportSettingsRows(kind, draft, context);
    const back = () => setOpen(null);
    const opened = rows.find((r) => r.id === open);

    const done = () => {
        const patch = staged.applied;
        leaveSheetsThen(() => onApply(patch));
    };

    return (
        <>
            <PhoneSheet
                tall
                title="Settings"
                onClose={onClose}
                footer={<ActionFooter layout="stacked" confirm={{ label: 'Done', onClick: done }} />}
            >
                <PhoneFieldScope>
                    <div className="flex flex-col gap-4 px-4 py-4">
                        {rows.map((row) => (
                            row.control === 'check' ? (
                                <SwitchRow
                                    key={row.id}
                                    label={row.label}
                                    checked={row.checked}
                                    onChange={(e) => staged.stage(row.patch(e.target.checked))}
                                />
                            ) : (
                                <div key={row.id} className="flex flex-col gap-1.5">
                                    {row.control === 'benchmark' ? (
                                        <BenchmarkPickerRow
                                            ledgerId={ledgerId}
                                            label={row.label}
                                            symbol={draft.benchmark ?? undefined}
                                            seriesCurrency={context?.seriesCurrency}
                                            onOpen={() => setOpen(row.id)}
                                        />
                                    ) : (
                                        <PickerRow
                                            label={row.label}
                                            value={row.valueText}
                                            placeholder=""
                                            pending={false}
                                            describedBy={row.control === 'choice' && row.unavailable !== undefined ? `${row.id}-why` : undefined}
                                            onOpen={() => setOpen(row.id)}
                                        />
                                    )}
                                    {row.control === 'choice' && row.unavailable !== undefined ? (
                                        <p id={`${row.id}-why`} className={cn('text-text-muted', PHONE_FIELD_TEXT.note)}>
                                            {row.unavailable}
                                        </p>
                                    ) : null}
                                </div>
                            )
                        ))}
                    </div>
                </PhoneFieldScope>
            </PhoneSheet>
            {opened?.control === 'choice' ? <ChoiceSheet row={opened} onPick={(patch) => { staged.stage(patch); back(); }} onClose={back} /> : null}
            {opened?.control === 'range' ? (
                <RangeSheet
                    spec={draft}
                    inception={opensAtInception({ kind })}
                    onStage={staged.stageRange}
                    onClose={back}
                />
            ) : null}
            {opened?.control === 'asOf' ? <AsOfSheet spec={draft} onStage={staged.stage} onClose={back} /> : null}
            {opened?.control === 'benchmark' ? (
                <BenchmarkSheet
                    ledgerId={ledgerId}
                    value={draft.benchmark ?? undefined}
                    seriesCurrency={context?.seriesCurrency}
                    canEdit={canEdit}
                    onPick={(benchmark) => staged.stage({ benchmark })}
                    onClose={back}
                />
            ) : null}
            {opened?.control === 'kinds' ? <KindsSheet spec={draft} onStage={staged.stage} onClose={back} /> : null}
        </>
    );
}

/**
 * The Benchmark row says what the desktop's closed control says: the benchmark's name with its
 * symbol, not the symbol alone (benchmarkModel's `shown`). Its own component, so only a kind that
 * has the row reads the ledger's benchmark list.
 */
function BenchmarkPickerRow({ ledgerId, label, symbol, seriesCurrency, onOpen }: {
    ledgerId: string;
    label: string;
    symbol: string | undefined;
    seriesCurrency: string | undefined;
    onOpen: () => void;
}) {
    const { shown } = useBenchmarkChoices(ledgerId, symbol, seriesCurrency);
    return <PickerRow label={label} value={shown} placeholder="" pending={false} onOpen={onOpen} />;
}

/** A choice row's sheet: its options (the unavailable ones with the desktop's reason), a tap stages and returns. */
function ChoiceSheet({ row, onPick, onClose }: {
    row: ChoiceRow;
    onPick: (patch: Partial<ReportSpec>) => void;
    onClose: () => void;
}) {
    return (
        <PhoneChoiceSheet
            title={row.label}
            options={row.options}
            value={row.value}
            onPick={(v) => onPick(row.patch(v))}
            onClose={onClose}
        />
    );
}
