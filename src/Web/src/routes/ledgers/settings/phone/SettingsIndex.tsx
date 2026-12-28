import { useParams } from '@tanstack/react-router';

import { MainArea } from '@/components/ui/SidebarLayout';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import { useLedgerAttention, type AttentionSeverity } from '@/lib/useLedgerAttention';
import { useLedgerRole } from '@/lib/useLedgerRole';

import { GoToMenu } from '../../phone/GoToMenu';
import { PhoneFieldScope } from '../../phone/PhoneFieldScope';
import { PhoneSectionIndex, type SectionRow } from '../../phone/PhoneSectionIndex';
import { PhoneTitleBar } from '../../register/investment/phone/PhoneControls';
import { SETTINGS_TABS, type SettingsTab } from '../settingsTabs';

/**
 * The sentence a section row's dot says, in the words the desktop's tab dot says them
 * (`AttentionDot`'s own: "<ledger> needs attention: N problems outstanding", critical ones named).
 */
function attentionSentence(context: string, severity: AttentionSeverity, count: number | undefined): string {
    const kind = severity === 'critical' ? 'critical problem' : 'problem';
    if (count === undefined) return `${context} needs attention: ${kind}s outstanding`;
    return `${context} needs attention: ${count} ${kind}${count === 1 ? '' : 's'} outstanding`;
}

/**
 * Settings on a phone, with no section open (ADR-0135 D1): the page's title bar (the Menu button, which
 * opens the Go to sheet, and "Settings") over nine 44px rows, in the desktop's order and words: General,
 * Members, Snapshots, Bank feeds, Quotes, Exchange rates, Notifications, Activity, Import layouts. The
 * list is not filtered by role, as the desktop's tab strip is not: each section draws what its reader
 * may do. Notifications carries the desktop's attention dot with its count, as its tab does.
 *
 * Opening a row is the page's (`onOpen`): the history rule (a section the index opened steps back to
 * it, one opened by address replaces itself with it) lives with the page that owns the sections. The
 * frame around it hides the rail and records the ledger as the last one opened.
 */
export function SettingsIndex({ onOpen }: { onOpen: (tab: SettingsTab) => void }) {
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const { ledger } = useLedgerRole(ledgerId);
    const attention = useLedgerAttention();
    const severity = attention.severityFor(ledgerId);
    const count = attention.countFor(ledgerId);

    const rows: SectionRow[] = SETTINGS_TABS.map((t) => ({
        id: t.id,
        label: t.label,
        attention: t.id === 'notifications' && severity !== null
            ? {
                kind: 'count',
                count,
                severity,
                sentence: attentionSentence(ledger?.name ?? 'This ledger', severity, count),
            }
            : undefined,
    }));

    return (
        <PhoneFieldScope>
            <MainArea>
                <PhoneTitleBar
                    ledgerId={ledgerId}
                    ledgerName={null}
                    accountName="Settings"
                    leading={<GoToMenu />}
                    onSelect={null}
                    onMore={null}
                />
                <div className="relative min-h-0 flex-1">
                    <div
                        role="region"
                        aria-label="Settings"
                        tabIndex={-1}
                        className="absolute inset-0 overflow-y-auto focus-visible:outline-none"
                    >
                        <div className="space-y-3 px-4 pb-safe pt-4">
                            <p className={cn('text-text-muted', PHONE_FIELD_TEXT.note)}>
                                Per-ledger administration.
                            </p>
                            <PhoneSectionIndex
                                title="Settings"
                                rows={rows}
                                onOpen={(id) => onOpen(id as SettingsTab)}
                            />
                        </div>
                    </div>
                </div>
            </MainArea>
        </PhoneFieldScope>
    );
}
