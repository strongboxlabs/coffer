import { FieldTextContext, PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import type { ReportSpec } from '@/types/report';

import { SwitchRow } from '../../phone/SwitchRow';
import { PhoneSheet } from '../../register/investment/phone/PhoneSheet';
import { KINDS_HINT, TRANSACTION_KINDS, kindOn, toggleKind } from '../kindsModel';

/**
 * The Transactions report's Kinds as a sheet over the Settings draft: a tick per kind, each
 * staged as it is pressed (as each of the desktop's ticks is written), the last kind on refused
 * (kindsModel). Closing the sheet returns to Settings; nothing reaches the report until Done there.
 */
export function KindsSheet({ spec, onStage, onClose }: {
    /** The draft: the kinds the sheet opens on. */
    spec: ReportSpec;
    onStage: (patch: Partial<ReportSpec>) => void;
    onClose: () => void;
}) {
    return (
        <PhoneSheet picker title="Kinds" onClose={onClose}>
            <FieldTextContext.Provider value={PHONE_FIELD_TEXT}>
                <div className="flex flex-col px-4 py-2">
                    {TRANSACTION_KINDS.map((kind) => (
                        <SwitchRow
                            key={kind}
                            label={kind}
                            checked={kindOn(spec.kinds, kind)}
                            onChange={() => {
                                const next = toggleKind(spec.kinds, kind);
                                if (next !== null) onStage({ kinds: next.kinds });
                            }}
                        />
                    ))}
                    <p className={cn('pt-1 text-text-muted', PHONE_FIELD_TEXT.note)}>{KINDS_HINT}</p>
                </div>
            </FieldTextContext.Provider>
        </PhoneSheet>
    );
}
