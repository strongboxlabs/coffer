import { pushDiff, text, type ConflictLine } from '@/components/conflict/conflictLines';
import type { PatchSecurityRequest, SecurityDetail } from '@/lib/types';

// The lines of the security editor's version-conflict dialog (FU-100): only the fields the
// Save would write that differ from the security now, labelled as the form labels them.

const yesNo = (value: boolean): string => (value ? 'Yes' : 'No');

export function securityConflictLines(
    body: Omit<PatchSecurityRequest, 'version'>,
    current: SecurityDetail,
): ConflictLine[] {
    const out: ConflictLine[] = [];
    const words = (label: string, mine: string | null | undefined, now: string | null | undefined) =>
        pushDiff(out, label, text(mine), text(now));
    words('Ticker', body.ticker, current.ticker);
    words('Quote symbol', body.quoteSymbol, current.quoteSymbol);
    if (body.quoteSymbolPublic !== undefined && body.quoteSymbolPublic !== null)
        pushDiff(out, 'Public quote symbol', yesNo(body.quoteSymbolPublic), yesNo(current.quoteSymbolPublic));
    words('CUSIP', body.cusip, current.cusip);
    words('Name', body.name, current.name);
    words('Asset class', body.assetClass, current.assetClass);
    words('Vehicle', body.vehicleType, current.vehicleType);
    words('Region', body.region, current.region);
    words('Size', body.equitySize, current.equitySize);
    words('Style', body.equityStyle, current.equityStyle);
    words('Duration', body.fiDuration, current.fiDuration);
    words('Credit', body.fiCredit, current.fiCredit);
    words('Tax character', body.taxCharacter, current.taxCharacter);
    if (body.isActive !== undefined && body.isActive !== null)
        pushDiff(out, 'Active', yesNo(body.isActive), yesNo(current.isActive));
    if (body.autoPrice !== undefined && body.autoPrice !== null)
        pushDiff(out, 'Auto-price', yesNo(body.autoPrice), yesNo(current.autoPrice));
    if (body.shareDecimals !== undefined && body.shareDecimals !== null)
        pushDiff(out, 'Share decimals', String(body.shareDecimals), String(current.shareDecimals));
    return out;
}
