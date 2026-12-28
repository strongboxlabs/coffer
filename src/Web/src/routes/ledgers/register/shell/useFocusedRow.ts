import { useCallback, useRef, useState } from 'react';

/**
 * The register's focus cursor: which row is outlined. The keyboard owns it on a
 * surface that has one (`useRegisterKeyboardNav`), and an arrival moves it
 * (`useRegisterArrivalFocus`), so the state lives apart from both: a surface with no
 * keyboard navigation still has an arrival outline, and one with both hands the same
 * cursor to each.
 */
export interface FocusedRow {
    focusedRowId: string | null;
    /** Set focus: updates the ref synchronously before queuing the React state update.
     *  ALWAYS use this, never a raw setter. */
    setFocusedRowId: (id: string | null) => void;
    /** Live ref mirror of `focusedRowId` for synchronous reads. */
    focusedRowIdRef: React.MutableRefObject<string | null>;
}

export function useFocusedRow(): FocusedRow {
    const [focusedRowId, setFocusedRowIdState] = useState<string | null>(null);
    // Mirror of focusedRowId in a ref so rapid-fire keydown handlers
    // (OS auto-repeat from holding Arrow Up/Down) AND click-then-
    // immediate-arrow sequences read the current value synchronously
    // — without this, the keydown handler reads the closure-captured
    // focusedRowId from React's last commit, which lags any setter
    // call that hasn't been committed yet.
    const focusedRowIdRef = useRef<string | null>(null);
    const setFocusedRowId = useCallback((id: string | null) => {
        focusedRowIdRef.current = id;
        setFocusedRowIdState(id);
    }, []);
    return { focusedRowId, setFocusedRowId, focusedRowIdRef };
}
