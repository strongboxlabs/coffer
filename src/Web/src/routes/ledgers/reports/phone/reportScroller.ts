import { createContext, useContext } from 'react';

/**
 * The scroll container of a report on a phone: the one element of the page that scrolls (the report
 * frame's, `ReportFramePhone`). A table that windows its rows against the page (`ReturnsTable`) reads it,
 * so its rows scroll with the page and share its scrollbar instead of scrolling in a box of their own.
 *
 * `undefined` is no frame at all (a table drawn alone), where nothing is windowed; `null` is a frame whose
 * container has not been created yet, which the frame sets as its first commit lands.
 */
const ReportScroller = createContext<HTMLElement | null | undefined>(undefined);

export const ReportScrollerProvider = ReportScroller.Provider;

export function useReportScroller(): HTMLElement | null | undefined {
    return useContext(ReportScroller);
}
