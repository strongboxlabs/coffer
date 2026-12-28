/**
 * What the public pages' text links read as on the phone (ADR-0135): `PhoneTextButton` at the note's
 * 13px and a 44px target, in the desktop's own link colour (muted, dark on hover) and weight, and
 * wrapping, because a link such as "Can't use your passkey? Use a recovery code" is wider than a
 * narrow phone's card and must not be cut. They are passed as `className`, which wins over the
 * button's accent colour and its no-wrap. `-ml-1` cancels the button's own 4px of side padding, so
 * the words start at the card's field edge, and the 44px target keeps its width.
 */
export const PUBLIC_PHONE_LINK =
    '-ml-1 justify-start whitespace-normal text-left font-normal text-text-muted hover:text-text';

/**
 * The public pages' phone text sizes where the card reads as a page of sentences rather than a form
 * (ADR-0135, Public pages on a phone): a sentence, a note under a heading or a one-line state is 16px, and
 * an alert in a bordered box is 15px. A field's own hint and error stay at the 13px of the field
 * text (`PHONE_FIELD_TEXT`). They are added after the desktop's size, so they win where the page is
 * on a phone and the desktop's classes are untouched.
 */
export const PUBLIC_PHONE_SENTENCE = 'text-base';
export const PUBLIC_PHONE_ALERT = 'text-[0.9375rem]';
