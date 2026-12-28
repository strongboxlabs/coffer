import { FIELD_LABEL_CLASS, PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';

/**
 * The type of an investment drill sheet's cards (ADR-0135): a card's own lines (its heading, the security's
 * name, a figure) are 15px on a 20px line, a step under the page's 16px so a card of five lines fits the
 * height the drawing gives it; the notes under them are the phone's 13px.
 */
export const DRILL_TEXT = 'text-[0.9375rem] leading-5';

/** A card's date in its heading: the word before it is muted, the date itself is a bold figure. */
export const DRILL_DATE = 'font-mono font-semibold';

/** A figure's caption as a card prints it: the desktop's small capitals at the phone's 13px. */
export const DRILL_LABEL = cn(FIELD_LABEL_CLASS, PHONE_FIELD_TEXT.label);

/** A figure under its caption: mono, 15px, bold only on a Total card. */
export const drillFigure = (strong: boolean): string => cn('min-w-0 break-words font-mono tabular-nums text-text', DRILL_TEXT, strong && 'font-semibold');
