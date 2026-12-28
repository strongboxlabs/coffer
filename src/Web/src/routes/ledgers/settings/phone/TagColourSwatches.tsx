import { usePendingButtonProps } from '@/components/ui/pending';
import { cn } from '@/lib/cn';
import { TAG_PALETTE } from '@/lib/tagPalette';

/** The ring a chosen swatch wears, the desktop picker's. */
const CHOSEN = 'ring-2 ring-accent ring-offset-2 ring-offset-surface';

/**
 * The tag colour picker on a phone: the desktop's swatches (`TAG_PALETTE`, and "No colour" where the
 * flow allows it) drawn as 44px circles in a grid of six across, so eleven read as two rows (six, then
 * five) and ten as six and four. A circle is its own touch target and the chosen one wears the ring.
 *
 * The words are the desktop's: "No colour" and "Colour #hex" name the buttons and `aria-pressed` says
 * which is chosen. `allowNone` is Create's alone: the edit endpoint sets a colour and cannot clear one,
 * so Edit offers the swatches only (ADR-0135, the tag colour). While the sheet's save is in flight
 * (`pending`) a press on a swatch is refused, as every control of a pending sheet is.
 */
export function TagColourSwatches({
    value,
    onChange,
    allowNone = false,
    pending = false,
}: {
    /** The chosen hex, lower-cased, or null for none. */
    value: string | null;
    onChange: (color: string | null) => void;
    allowNone?: boolean;
    /** The sheet's save is in flight. */
    pending?: boolean;
}) {
    const pendingProps = usePendingButtonProps();
    return (
        <div className="grid grid-cols-6 justify-items-center gap-2">
            {allowNone ? (
                <button
                    type="button"
                    aria-label="No colour"
                    aria-pressed={value === null}
                    {...pendingProps(pending, () => onChange(null))}
                    className={cn(
                        'size-control-44px rounded-full border border-border bg-surface-hover',
                        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                        value === null && CHOSEN,
                    )}
                />
            ) : null}
            {TAG_PALETTE.map((hex) => (
                <button
                    key={hex}
                    type="button"
                    aria-label={`Colour ${hex}`}
                    aria-pressed={value === hex}
                    {...pendingProps(pending, () => onChange(hex))}
                    style={{ backgroundColor: hex }}
                    className={cn(
                        'size-control-44px rounded-full border border-black/10',
                        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                        value === hex && CHOSEN,
                    )}
                />
            ))}
        </div>
    );
}
