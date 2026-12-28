import type { ChoiceOption } from '../dashboardCatalog';

// Whether a choice setting's options fit the phone's segmented bar, or are chosen in a sheet.
//
// The bar (`SegmentedControl size="touch"`) gives each option an equal share of the row and never
// wraps: a label is `whitespace-nowrap`, 16px, with 12px either side. The narrowest phone the app
// draws for is 360px wide; the page pads 16px a side and the settings panel 16px a side, so the
// bar is 296px. A list whose labels would not fit that is chosen in a sheet instead.

/** The bar's width on a 360px phone: the page's and the settings panel's 16px a side taken off. */
export const SEGMENTED_BAR_PX = 360 - 2 * 16 - 2 * 16;
/** One segment's padding: 12px either side. */
const SEGMENT_PADDING_PX = 24;
/** An average glyph of 16px text, digits included. Rounded up, so a bar that is judged to fit does. */
const GLYPH_PX = 8.5;

/** Whether the options' labels fit one row of the touch bar on the narrowest phone. */
export function fitsSegmentedBar(options: readonly Pick<ChoiceOption, 'label'>[]): boolean {
    const chars = options.reduce((sum, o) => sum + o.label.length, 0);
    return chars * GLYPH_PX + options.length * SEGMENT_PADDING_PX <= SEGMENTED_BAR_PX;
}
