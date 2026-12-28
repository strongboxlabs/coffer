import { createContext, useContext } from 'react';

// What a screen uses to raise a notice (Toast.tsx draws it).

/** How long a notice stays when nothing is pressed. */
export const TOAST_TIMEOUT_MS = 4000;

export interface ToastApi {
    /** Show a message, replacing any on screen. */
    show: (message: string) => void;
    /** Take the message down now. */
    dismiss: () => void;
}

export const ToastContext = createContext<ToastApi | null>(null);

const NO_TOAST: ToastApi = { show: () => {}, dismiss: () => {} };

/**
 * Where a screen raises its notice. Outside a provider it does nothing: a surface that
 * is not wrapped has nowhere to show one, and a refused press is still refused.
 */
export function useToast(): ToastApi {
    return useContext(ToastContext) ?? NO_TOAST;
}
