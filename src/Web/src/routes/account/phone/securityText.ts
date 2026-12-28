import { CAPTION_CASE_CLASS, PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';

// The text faces Account security draws on a phone, kept apart from the section card so that file
// exports only a component.

/** A muted line at the phone's 13px note size: dates, hints, status lines. */
export const NOTE = cn('text-text-muted', PHONE_FIELD_TEXT.note);

/** A refusal's line, in the error colour, at the note size. */
export const FAILURE = cn('text-state-danger', PHONE_FIELD_TEXT.note);

/** A caption over a block that is not a field (Server URL), in the field captions' face at the phone's size. */
export const BLOCK_CAPTION = cn('font-semibold text-text-muted', CAPTION_CASE_CLASS, PHONE_FIELD_TEXT.label);
