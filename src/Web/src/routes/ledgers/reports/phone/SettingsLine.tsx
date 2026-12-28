import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';

/**
 * The report's settings in one line, in the controls' own words and order ("Expenses · Category ·
 * Month · Last 12 months · Posted"), at the phone's 13px note size. The line is
 * `settingsLineOf` over the same rows the Settings sheet draws, so it cannot say what a row does
 * not. Nothing is drawn for a report with no settings to say.
 */
export function SettingsLine({ text }: { text: string }) {
    if (text === '') return null;
    return <p className={cn('text-text-muted', PHONE_FIELD_TEXT.note)}>{text}</p>;
}
