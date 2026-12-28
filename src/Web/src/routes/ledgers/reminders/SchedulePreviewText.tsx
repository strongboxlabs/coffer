import { Fragment } from 'react';

/** An ISO date (`YYYY-MM-DD`) wherever the preview line holds one. */
const ISO_DATE = /(\d{4}-\d{2}-\d{2})/;

/**
 * The preview line's text (`schedulePreview`) with each ISO date unbreakable. A browser may break
 * a line after a hyphen, so on a narrow line "until 2026-12-20" could end one line at "2026-12-"
 * and start the next with "20". Each date is its own no-wrap span, so the line breaks before the
 * date and never inside it. The text itself is the preview's, unchanged.
 */
export function SchedulePreviewText({ text }: { text: string }) {
    return (
        <>
            {text.split(ISO_DATE).map((part, i) => (
                // The parts alternate text, date, text: the position is the identity.
                <Fragment key={i}>
                    {i % 2 === 1 ? <span className="whitespace-nowrap">{part}</span> : part}
                </Fragment>
            ))}
        </>
    );
}
