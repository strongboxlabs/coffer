import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';

/** A setting's caption in a settings panel: the desktop's 12px medium muted, at the phone's 13px note size. */
export const PHONE_SETTING_LABEL = cn('font-medium text-text-muted', PHONE_FIELD_TEXT.note);
