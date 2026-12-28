import { useCallback, useEffect, useRef } from 'react';

/**
 * A function whose identity never changes and that always calls the latest `fn`: for a
 * handler handed to memoised rows, where a callback that changed with every render would
 * re-draw each of them.
 */
export function useStableCallback<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
    const latest = useRef(fn);
    useEffect(() => {
        latest.current = fn;
    });
    return useCallback((...args: A) => latest.current(...args), []);
}
