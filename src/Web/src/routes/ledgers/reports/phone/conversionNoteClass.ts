/**
 * How a report's conversion notes read on a phone (ADR-0135): the 13px note size, and the "Exchange rates →"
 * link underlined at rest, since a phone has no hover to draw the underline the desktop shows on one. Given to
 * `LedgerConversionNote` and `MissingRateNote` as their `className`, so the shared components stay the
 * desktop's.
 */
export const CONVERSION_NOTE_CLASS = 'text-[0.8125rem] [&_a]:underline [&_a]:underline-offset-2';
