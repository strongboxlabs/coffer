import { ApiError } from './api';
import type { CsvMappingProblem } from './types';

// Single source for turning an unknown thrown value into a user-facing string —
// was copy-pasted as `errorMessageFor` across 6+ files with divergent fallback
// wording. Prefer the ApiError.detail; otherwise any message; else the fallback.

/** The problems an API refusal carries (a mapping document that does not validate); empty
 *  for any other error. */
export function problemsOf(error: unknown): readonly CsvMappingProblem[] {
    return error instanceof ApiError ? error.problems : [];
}

export function errorMessage(error: unknown, fallback = 'Something went wrong.'): string {
    if (error instanceof ApiError) return error.detail;
    if (
        typeof error === 'object' &&
        error !== null &&
        'message' in error &&
        typeof (error as { message: unknown }).message === 'string' &&
        (error as { message: string }).message.length > 0
    ) {
        return (error as { message: string }).message;
    }
    return fallback;
}
