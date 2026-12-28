import type { ReactNode } from 'react';

import { FieldSizeContext, FieldTextContext, PHONE_FIELD, PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';

/**
 * The phone's field sizing for the controls inside: 48px boxes, 16px text, 13px captions and notes.
 * Every phone page that draws a desktop form (the Overview's widget settings, the System and
 * Settings sections, the public pages) wraps it in this (ADR-0135, shared phone pieces). It moved here from
 * `home/phone/PhoneSettingControls.tsx`, which re-exports it.
 */
export function PhoneFieldScope({ children }: { children: ReactNode }) {
    return (
        <FieldSizeContext.Provider value={PHONE_FIELD}>
            <FieldTextContext.Provider value={PHONE_FIELD_TEXT}>{children}</FieldTextContext.Provider>
        </FieldSizeContext.Provider>
    );
}
