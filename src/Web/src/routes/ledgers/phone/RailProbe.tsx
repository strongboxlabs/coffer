import { useEffectiveLedger } from '@/components/useEffectiveLedger';

/**
 * Draws the ledger the rail's own hook answers for (`reloadedRailProbe`'s page). Its own file:
 * a file that draws a component exports nothing else (react-refresh/only-export-components).
 */
export function RailProbe() {
    const { ledgerId } = useEffectiveLedger();
    return <p data-testid="effective-ledger">{ledgerId ?? 'none'}</p>;
}
