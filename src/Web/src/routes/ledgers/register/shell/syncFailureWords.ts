import { ApiError } from '@/lib/api';

/**
 * What a Sync account that failed says, on every register and layout that offers it: the
 * server's own reason when it gave one, else this sentence (the request never got an
 * answer). One module, so the desktop's notice and the phone's More sheet cannot word the
 * same failure two ways.
 */
export const SYNC_NOT_FINISHED = 'The sync did not finish.';

/** The heading of the desktop's notice for a failed Sync account. */
export const SYNC_FAILED_TITLE = "Couldn't sync this account";

export function syncFailureWords(error: unknown): string {
    return error instanceof ApiError ? error.detail : SYNC_NOT_FINISHED;
}
