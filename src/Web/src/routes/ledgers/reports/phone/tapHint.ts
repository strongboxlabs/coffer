/**
 * A desktop hint that says "Click for ..." (a figure that opens its transactions, its holdings,
 * its sales, its balances or its lots) as the phone says it: "Tap for ...". Only the leading
 * verb changes, so the rest of the words stay the desktop's; a hint that does not begin with
 * "Click" is returned as it is.
 */
export function tapHint(hint: string): string {
    return hint.replace(/^Click\b/, 'Tap');
}
