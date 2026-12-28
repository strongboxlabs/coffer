import { createContext, useContext } from 'react';

/**
 * What the Structure frame hands the tab drawn inside it: the one element of the page that scrolls
 * (a windowed list scrolls with the page, `useWindowedList`) and the slot beside that scroll region
 * where a floating pill sits, so the pill stays in reach while the list moves under it
 * (`StructurePill`). Both are elements held in state, null until the frame has mounted them.
 */
export interface StructureScrollValue {
    scrollParent: HTMLElement | null;
    pillSlot: HTMLElement | null;
}

const NONE: StructureScrollValue = { scrollParent: null, pillSlot: null };

export const StructureScrollContext = createContext<StructureScrollValue>(NONE);

/** The frame's scroll container and pill slot; both null outside a `PhoneStructureFrame`. */
export function useStructureScroll(): StructureScrollValue {
    return useContext(StructureScrollContext);
}
