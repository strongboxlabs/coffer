import { useEffect, useRef } from 'react';

import { ActionFooter } from '@/components/ui/ActionFooter';

import { EditorSheetFrame } from '../../register/investment/phone/editor/EditorSheetFrame';
import { twoAmountLine } from './accountSheetChoices';

/**
 * What the account sheet shows in place of its form when a saved currency change left transfers
 * keeping two amounts (ADR-0114 D13): the sheet and its title stay, the line says how many, and one
 * full-width Done in the stacked footer closes it, as Close does. Focus goes to Done, since the
 * control that saved is gone with the form. The save's own work (refresh, selection) is already
 * done; Done only closes.
 */
export function AccountTwoAmountDone({ title, subtitle, count, onClose }: {
    title: string;
    subtitle: string;
    count: number;
    onClose: () => void;
}) {
    const doneRef = useRef<HTMLButtonElement | null>(null);
    useEffect(() => {
        doneRef.current?.focus();
    }, []);
    return (
        <EditorSheetFrame
            title={title}
            subtitle={subtitle}
            pending={false}
            onClose={onClose}
            bodySections={<p role="status" className="pt-3 text-base text-text">{twoAmountLine(count)}</p>}
            footer={<ActionFooter layout="stacked" confirm={{ label: 'Done', onClick: onClose }} confirmRef={doneRef} />}
        />
    );
}
