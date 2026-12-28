import { useContext } from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { FieldSizeContext, FieldTextContext, PHONE_FIELD, PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';

import { PhoneFieldScope as ReExported } from '../home/phone/PhoneSettingControls';
import { PhoneFieldScope } from './PhoneFieldScope';

/**
 * The phone's field scope, shared by every phone page (ADR-0135, shared phone pieces): inside it a field is 48px
 * with 16px text and its captions and notes 13px; the Overview's widget-settings file keeps
 * exporting it under the same name so its importers are unchanged.
 */

function Probe() {
    const size = useContext(FieldSizeContext);
    const text = useContext(FieldTextContext);
    return <p data-testid="probe">{`${size}|${text.note}|${text.symbol}`}</p>;
}

describe('PhoneFieldScope', () => {
    it('gives the controls inside it the phone field size and text', () => {
        render(<PhoneFieldScope><Probe /></PhoneFieldScope>);

        expect(screen.getByTestId('probe')).toHaveTextContent(
            `${PHONE_FIELD}|${PHONE_FIELD_TEXT.note}|${PHONE_FIELD_TEXT.symbol}`,
        );
    });

    it('gives nothing outside it', () => {
        render(<Probe />);

        expect(screen.getByTestId('probe').textContent).toBe('||');
    });

    it('is the same component the Overview\'s widget-settings file exports', () => {
        expect(ReExported).toBe(PhoneFieldScope);
    });
});
