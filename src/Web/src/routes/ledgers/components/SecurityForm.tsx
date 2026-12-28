import { useState } from 'react';

import { Checkbox } from '@/components/ui/Checkbox';
import { PHONE_FIELD_TEXT, useFieldSizeClass, useFieldText } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import type {
    CreateSecurityRequest,
    PatchSecurityRequest,
    SecurityDetail,
} from '@/lib/types';
import { SECURITY_ASSET_CLASSES } from '@/lib/types';

/**
 * Shared state + rendering for the security create / edit forms. Add and Edit
 * are the same form for everything they have in common — ticker, quote symbol,
 * the public/private quote-symbol flag, CUSIP, name, asset class, and
 * auto-pricing — plus the identical gating logic (auto-pricing needs a symbol; a
 * bare ticker is always public) and payload rules. This is the single source of
 * truth for all of that, so the two dialogs can't drift.
 *
 * Edit-only fields (rich classification, look-through sleeves, the Active
 * toggle) are NOT shared, so the Edit dialog passes them in via the
 * <see cref="SecurityFormFields"/> `extras` slot, which renders between the
 * asset class and the auto-price toggle.
 *
 * The share-decimals field (ADR-0120) is shared too: Add and Edit both set it. Its
 * Moneydance note shows only when the loaded security has imported trades.
 */
/** What a new security allows until its owner says otherwise (ADR-0120). */
const DEFAULT_SHARE_DECIMALS = 4;

/** The places the field's text names: a whole number from 0 to 12, else null. */
function parseShareDecimals(text: string): number | null {
    const trimmed = text.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const n = Number(trimmed);
    return n >= 0 && n <= 12 ? n : null;
}

export function useSecurityForm(initial?: Partial<SecurityDetail>) {
    const [name, setName] = useState(initial?.name ?? '');
    const [ticker, setTicker] = useState(initial?.ticker ?? '');
    const [cusip, setCusip] = useState(initial?.cusip ?? '');
    const [assetClass, setAssetClass] = useState(initial?.assetClass ?? '');
    const [quoteSymbol, setQuoteSymbol] = useState(initial?.quoteSymbol ?? '');
    const [autoPrice, setAutoPrice] = useState(initial?.autoPrice ?? true);
    const [quoteSymbolPublic, setQuoteSymbolPublic] = useState(initial?.quoteSymbolPublic ?? true);
    // The places a typed share count may carry (ADR-0120). Held as the typed text so a
    // half-typed or out-of-range entry shows its message instead of snapping back.
    const [shareDecimals, setShareDecimals] = useState(String(initial?.shareDecimals ?? DEFAULT_SHARE_DECIMALS));
    // The Moneydance note under the field: only for a security whose imported trades the
    // consistency check judges at this setting.
    const judgesImportedTrades = initial?.hasMoneydanceImportedTrades ?? false;

    // Auto-pricing needs a symbol to match/fetch — a ticker OR a quote symbol
    // (public or private: a private quote symbol is still priced by the feed).
    const hasSymbol = ticker.trim().length > 0 || quoteSymbol.trim().length > 0;
    const shareDecimalsValue = parseShareDecimals(shareDecimals);
    const isValid = name.trim().length > 0 && shareDecimalsValue !== null;

    // A bare ticker is always public; only send "not public" with a symbol.
    const effectiveQuoteSymbolPublic = quoteSymbol.trim().length > 0 ? quoteSymbolPublic : true;
    // Auto-pricing needs a symbol; force it off when there's none.
    const effectiveAutoPrice = hasSymbol ? autoPrice : false;

    function buildCreatePayload(): CreateSecurityRequest {
        return {
            name: name.trim(),
            ticker: ticker.trim() === '' ? null : ticker.trim(),
            cusip: cusip.trim() === '' ? null : cusip.trim(),
            assetClass: assetClass === '' ? null : assetClass,
            quoteSymbol: quoteSymbol.trim() === '' ? null : quoteSymbol.trim(),
            autoPrice: effectiveAutoPrice,
            quoteSymbolPublic: effectiveQuoteSymbolPublic,
            shareDecimals: shareDecimalsValue ?? DEFAULT_SHARE_DECIMALS,
        };
    }

    /** The subset of the PATCH body that Add + Edit share. Edit spreads this and
     *  adds its classification / isActive fields. Empty string clears (→ null),
     *  matching the override-style PATCH semantics. */
    function buildPatchShared(): Omit<PatchSecurityRequest, 'version'> {
        return {
            name: name.trim(),
            ticker: ticker.trim(),
            cusip: cusip.trim(),
            assetClass: assetClass === '' ? '' : assetClass,
            quoteSymbol: quoteSymbol.trim(),
            autoPrice: effectiveAutoPrice,
            quoteSymbolPublic: effectiveQuoteSymbolPublic,
            shareDecimals: shareDecimalsValue ?? undefined,
        };
    }

    return {
        name, setName,
        ticker, setTicker,
        cusip, setCusip,
        assetClass, setAssetClass,
        quoteSymbol, setQuoteSymbol,
        autoPrice, setAutoPrice,
        quoteSymbolPublic, setQuoteSymbolPublic,
        shareDecimals, setShareDecimals, shareDecimalsValue, judgesImportedTrades,
        hasSymbol, isValid,
        buildCreatePayload, buildPatchShared,
    };
}

export type SecurityFormState = ReturnType<typeof useSecurityForm>;

const INPUT_CLS =
    'w-full rounded border border-border bg-surface px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';

/**
 * The shared fields, in the order both dialogs render them: ticker, quote
 * symbol, the public-quote-symbol flag, CUSIP, name, asset class, [extras],
 * auto-price. `extras` (edit-only classification / sleeves / Active) slots in
 * before the auto-price toggle so the auto-price control stays last in both.
 */
export function SecurityFormFields({
    form,
    errorCode,
    extras,
    touchRows = false,
}: {
    form: SecurityFormState;
    errorCode?: string;
    extras?: React.ReactNode;
    /** Draw the two checkbox rows as the phone's 44 px rows; the dialogs keep today's drawing. */
    touchRows?: boolean;
}) {
    // A layout that sizes its fields (the phone's sheet) says so through the field contexts;
    // outside one both are empty and the form is the dialogs'.
    const inputCls = cn(INPUT_CLS, useFieldSizeClass());
    return (
        <>
            <Field
                label="Ticker"
                hint="Optional. Case-insensitive uniqueness within this ledger."
                error={errorCode === 'security-duplicate-ticker'
                    ? 'A security with this ticker already exists in this ledger.'
                    : undefined}
            >
                <input
                    type="text"
                    value={form.ticker}
                    onChange={(e) => form.setTicker(e.target.value)}
                    placeholder="e.g. ABCDX"
                    className={inputCls}
                />
            </Field>
            <Field
                label="Quote symbol"
                hint="Symbol sent to the price provider when it differs from the ticker — blank uses the ticker."
            >
                <input
                    type="text"
                    value={form.quoteSymbol}
                    onChange={(e) => form.setQuoteSymbol(e.target.value)}
                    placeholder="defaults to ticker"
                    className={inputCls}
                />
            </Field>
            <CheckRow
                touch={touchRows}
                title="Public quote symbol"
                hint={(
                    <>
                        Uncheck for a private / feed-only symbol (e.g. a 529 portfolio
                        number): matched only against your bank feed, never sent to
                        external price providers.
                    </>
                )}
                checked={form.quoteSymbol.trim().length > 0 ? form.quoteSymbolPublic : true}
                disabled={form.quoteSymbol.trim().length === 0}
                onChange={(checked) => form.setQuoteSymbolPublic(checked)}
            />
            <Field
                label="CUSIP"
                hint="Optional."
                error={errorCode === 'security-duplicate-cusip'
                    ? 'A security with this CUSIP already exists in this ledger.'
                    : undefined}
            >
                <input
                    type="text"
                    value={form.cusip}
                    onChange={(e) => form.setCusip(e.target.value)}
                    placeholder="e.g. 000000AA7"
                    className={inputCls}
                />
            </Field>
            <Field
                label="Name"
                required
                error={errorCode === 'security-name-required' ? 'Name is required.' : undefined}
            >
                <input
                    type="text"
                    value={form.name}
                    onChange={(e) => form.setName(e.target.value)}
                    required
                    autoFocus
                    placeholder="e.g. Broad Market Index Fund"
                    className={inputCls}
                />
            </Field>
            <Field label="Asset class">
                <select
                    value={form.assetClass}
                    onChange={(e) => form.setAssetClass(e.target.value)}
                    className={inputCls}
                >
                    <option value="">— None —</option>
                    {SECURITY_ASSET_CLASSES.map((cls) => (
                        <option key={cls} value={cls}>{cls.replace(/_/g, ' ')}</option>
                    ))}
                </select>
            </Field>
            <Field
                label="Share decimals"
                hint="The most decimal places a share count of this security can have when you type it in a trade, 0 to 12."
                error={form.shareDecimalsValue === null || errorCode === 'security-share-decimals-invalid'
                    ? 'Enter a whole number from 0 to 12.'
                    : undefined}
            >
                <input
                    type="text"
                    inputMode="numeric"
                    value={form.shareDecimals}
                    onChange={(e) => form.setShareDecimals(e.target.value)}
                    aria-describedby={form.judgesImportedTrades ? 'share-decimals-note' : undefined}
                    className={inputCls}
                />
                {form.judgesImportedTrades ? (
                    <span id="share-decimals-note" className="text-xs text-text-subtle">
                        Coffer also uses this to judge this security&apos;s imported trades in Check consistency.
                    </span>
                ) : null}
            </Field>

            {extras}

            <CheckRow
                touch={touchRows}
                title="Auto-update prices"
                hint={!form.hasSymbol ? <>Add a ticker or quote symbol to enable.</> : undefined}
                checked={form.hasSymbol ? form.autoPrice : false}
                disabled={!form.hasSymbol}
                onChange={(checked) => form.setAutoPrice(checked)}
            />
        </>
    );
}

/**
 * One checkbox row of the form: a native box in a small-text label by default (the dialogs'
 * drawing), or with `touch` the phone sheet's: the teal box on a 44 px row, its hint at the
 * phone's 13 px note size (ADR-0135).
 */
function CheckRow({ touch, title, hint, checked, disabled, onChange }: {
    touch: boolean;
    title: string;
    hint?: React.ReactNode;
    checked: boolean;
    disabled: boolean;
    onChange: (checked: boolean) => void;
}) {
    if (touch) {
        return (
            <Checkbox
                boxSize="lg"
                label={(
                    <>
                        {title}
                        {hint ? <span className={cn('block text-text-subtle', PHONE_FIELD_TEXT.note)}>{hint}</span> : null}
                    </>
                )}
                checked={checked}
                disabled={disabled}
                onChange={(e) => onChange(e.target.checked)}
                wrapperClassName="min-h-control-44px gap-3 text-base text-text"
            />
        );
    }
    return (
        <label className="flex items-start gap-2 text-sm">
            <input
                type="checkbox"
                className="mt-0.5"
                checked={checked}
                disabled={disabled}
                onChange={(e) => onChange(e.target.checked)}
            />
            <span>
                {title}
                {hint ? <span className="block text-xs text-text-subtle">{hint}</span> : null}
            </span>
        </label>
    );
}

function Field({
    label,
    hint,
    error,
    required,
    children,
}: {
    label: string;
    hint?: string;
    error?: string;
    required?: boolean;
    children: React.ReactNode;
}) {
    const text = useFieldText();
    return (
        <label className="flex flex-col gap-1">
            <span className={cn('text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted', text.label)}>
                {label}
                {required ? <span aria-hidden className="ml-0.5 text-state-danger">*</span> : null}
            </span>
            {children}
            {error ? (
                <span role="alert" className={cn('text-xs text-state-danger', text.note)}>{error}</span>
            ) : hint ? (
                <span className={cn('text-xs text-text-subtle', text.note)}>{hint}</span>
            ) : null}
        </label>
    );
}
