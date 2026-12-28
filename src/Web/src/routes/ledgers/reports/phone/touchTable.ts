/**
 * The classes every report table shares in its `touch` drawing (ADR-0135 D2): the phone's 44px
 * targets laid over the desktop table's own markup. A table with no `touch` never reads them, so its
 * markup stays the desktop's, byte for byte.
 */

/** A table row, header row or total row: 44px tall at the least. */
export const TOUCH_ROW = 'h-control-44px';

/** A figure that opens its transactions, filling its 44px cell: the desktop's drill button, taller. */
export const TOUCH_FIGURE = 'flex h-control-44px w-full items-center justify-end rounded-sm px-2 text-right';

/** The first column's header cell: held at the left and above the figures as they scroll under it. */
export const TOUCH_FIRST_HEAD = 'left-0 z-20 pl-2';

/**
 * The first column's row header: held at the left, on the table's own ground so figures pass under it. It is
 * opaque and carries no tint, so nothing sets it apart from the rows beside it (ADR-0135 D2).
 */
export const TOUCH_FIRST_CELL = 'sticky left-0 z-10 bg-surface pl-2';
