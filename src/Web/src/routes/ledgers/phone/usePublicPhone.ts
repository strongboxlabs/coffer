import { createContext, useContext } from 'react';

/** Set by `PublicPhoneFrame` for what it draws; false everywhere else. */
export const PublicPhoneContext = createContext(false);

/**
 * True inside `PublicPhoneFrame`. A card body shared by both layouts (the sign-in form, the recovery
 * codes, the welcome panel) reads it to draw its touch form, where the desktop drawing passes nothing.
 * It lives in its own file so the frame's file exports only the component.
 */
export function usePublicPhone(): boolean {
    return useContext(PublicPhoneContext);
}
