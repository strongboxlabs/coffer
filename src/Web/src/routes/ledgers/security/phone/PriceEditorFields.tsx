import { useId } from 'react';

import { FieldLabel } from '@/components/ui/FieldLabel';
import { useFieldSizeClass } from '@/components/ui/fieldSize';
import { Input } from '@/components/ui/Input';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { cn } from '@/lib/cn';

import type { usePriceEditor } from '../usePriceEditor';
import { SheetNote } from './securitySheetParts';

type PriceEditor = ReturnType<typeof usePriceEditor>;

/** The refusals the Currency field shows as its own state (the desktop dialog's `aria-invalid`). */
const CURRENCY_CODES: ReadonlySet<string> = new Set(['security-price-currency-invalid', 'security-price-currency-required']);

/** A price, high or low: the figure in its currency's symbol, right-aligned in the mono face. It is a
 *  price, not money, so nothing is rounded as it is typed (ADR-0114 D15). */
function PriceFigureField({ id, label, currency, value, onChange, required, pending }: {
    id: string;
    label: string;
    currency: string | null;
    value: string;
    onChange: (next: string) => void;
    required?: boolean;
    pending: boolean;
}) {
    const sizeClass = useFieldSizeClass();
    return (
        <div className="flex min-w-0 flex-col gap-1.5">
            {/* `htmlFor`, not wrapping: the symbol inside the field is not part of its name. */}
            <FieldLabel htmlFor={id}>{label}</FieldLabel>
            <MoneyInput
                id={id}
                price
                currency={currency}
                value={value}
                onValueChange={onChange}
                required={required}
                pending={pending}
                className={cn(
                    'w-full rounded-md border border-border bg-surface text-right font-mono tabular-nums text-text',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                    'aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
                    sizeClass,
                )}
            />
        </div>
    );
}

/**
 * The price sheet's six fields, in the desktop dialog's order and words: Date, Price, Currency
 * (three letters, with its hint), High, Low and Volume. Every value is `usePriceEditor`'s; nothing
 * here holds one. The phone does not focus Price on open (a keypad would rise under the sheet), as
 * no phone editor focuses a field on open.
 */
export function PriceEditorFields({ editor }: { editor: PriceEditor }) {
    const dateId = useId();
    const volumeId = useId();
    const { ids, busy } = editor;
    const currencyRefused = editor.errorCode !== undefined && CURRENCY_CODES.has(editor.errorCode);
    return (
        <>
            <div className="flex min-w-0 flex-col gap-1.5">
                <FieldLabel htmlFor={dateId}>Date *</FieldLabel>
                <Input
                    id={dateId}
                    type="date"
                    value={editor.priceDate}
                    onChange={(e) => editor.setPriceDate(e.target.value)}
                    required
                    pending={busy}
                />
            </div>
            <PriceFigureField
                id={ids.priceId}
                label="Price *"
                currency={editor.priceCurrency}
                value={editor.priceStr}
                onChange={editor.setPriceStr}
                required
                pending={busy}
            />
            <div className="flex min-w-0 flex-col gap-1.5">
                <FieldLabel htmlFor={ids.currencyId}>Currency *</FieldLabel>
                <Input
                    id={ids.currencyId}
                    aria-describedby={ids.currencyHintId}
                    type="text"
                    value={editor.currencyStr}
                    onChange={(e) => editor.setCurrencyStr(e.target.value)}
                    required
                    maxLength={3}
                    autoComplete="off"
                    autoCapitalize="characters"
                    autoCorrect="off"
                    spellCheck={false}
                    placeholder="e.g. USD"
                    aria-invalid={currencyRefused ? true : undefined}
                    pending={busy}
                    className="font-mono uppercase"
                />
                <SheetNote id={ids.currencyHintId}>{editor.currencyHint}</SheetNote>
            </div>
            <PriceFigureField
                id={ids.highId}
                label="High"
                currency={editor.priceCurrency}
                value={editor.highStr}
                onChange={editor.setHighStr}
                pending={busy}
            />
            <PriceFigureField
                id={ids.lowId}
                label="Low"
                currency={editor.priceCurrency}
                value={editor.lowStr}
                onChange={editor.setLowStr}
                pending={busy}
            />
            <div className="flex min-w-0 flex-col gap-1.5">
                <FieldLabel htmlFor={volumeId}>Volume</FieldLabel>
                <Input
                    id={volumeId}
                    type="number"
                    step="1"
                    inputMode="numeric"
                    value={editor.volumeStr}
                    onChange={(e) => editor.setVolumeStr(e.target.value)}
                    pending={busy}
                    className="font-mono"
                />
            </div>
        </>
    );
}
