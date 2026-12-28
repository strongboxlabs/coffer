/**
 * The bar at the top edge of a bottom sheet, drawn as the phone's sheets draw it. Decoration
 * only: the sheet closes by its own controls, the backdrop, Escape and Back.
 */
export function SheetGrabBar() {
    return <div aria-hidden className="mx-auto mt-2 h-fixed-6px w-fixed-40px flex-none rounded-full bg-border-strong" />;
}
