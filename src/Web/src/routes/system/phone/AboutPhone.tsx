import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { Panel, PanelBody } from '@/components/ui/Panel';
import { cn } from '@/lib/cn';

import { KeyValueRow } from '../../ledgers/phone/KeyValueRow';
import { useAboutVersion } from '../useAboutVersion';

/**
 * System, About on a phone (ADR-0135 D1): the desktop's three version rows (UI, API, DB) over the same
 * read (`useAboutVersion`), each a label and its value. A value is the desktop's mono, and one that
 * does not fit wraps within its own half. While the read is pending the API and DB rows say
 * "Loading…"; when it failed they say "Unavailable", and there is no Retry, as on the desktop.
 */
export function AboutPhone() {
    const rows = useAboutVersion();
    return (
        <section className="space-y-3">
            <header className="space-y-1">
                <h2 className="text-base font-semibold">About</h2>
                <p className={cn('text-text-muted', PHONE_FIELD_TEXT.note)}>
                    Versions of each layer. Matching UI and API build numbers
                    confirm both were built from the same commit.
                </p>
            </header>
            <Panel>
                <PanelBody>
                    {rows.map((row) => (
                        <KeyValueRow key={row.label} label={row.label} mono>
                            <span className={cn(row.muted ? 'text-text-subtle' : 'text-text')}>{row.value}</span>
                        </KeyValueRow>
                    ))}
                </PanelBody>
            </Panel>
        </section>
    );
}
