/** A ticker is one to five letters or dots. */
const TICKER_SHAPE = /^[A-Za-z.]+$/;
const TICKER_MAX_LENGTH = 5;

/**
 * What "Add security" opens with, from the text typed in the security picker: a ticker is
 * one to five letters or dots, so such a query becomes the Ticker, upper-cased; anything
 * else is a name search and goes to the Name. Exactly one of the two is set, so every
 * layout's dialog opens the same way.
 */
export function securityCreatePrefill(query: string): {
    initialTicker: string | undefined;
    initialName: string | undefined;
} {
    const isTicker = query.length > 0 && query.length <= TICKER_MAX_LENGTH && TICKER_SHAPE.test(query);
    return isTicker
        ? { initialTicker: query.toUpperCase(), initialName: undefined }
        : { initialTicker: undefined, initialName: query };
}
