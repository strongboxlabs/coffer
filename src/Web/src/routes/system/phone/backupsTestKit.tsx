import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { BackupRetention, BackupSchedule, BackupSummary, DriveSyncStatus } from '@/lib/types';

import { renderPage } from '../../ledgers/phone/pagePiecesTestKit';
import { BackupsPanel } from '../BackupsPanel';
import { BackupsPhone } from './BackupsPhone';

// What the Backups tests of both layouts share: synthetic fixtures, the routes every Backups read
// answers, and a render of each layout over them. Names, ids and passphrases are synthetic.

export const BACKUP_A: BackupSummary = {
    id: 'coffer-20261225T020000000Z-0a1b2c3d', sizeBytes: 1_258_291, createdAtUtc: '2026-12-25T02:00:00Z', pinned: false,
};
export const BACKUP_B: BackupSummary = {
    id: 'coffer-20261224T020000000Z-0a1b2c3e', sizeBytes: 1_153_434, createdAtUtc: '2026-12-24T02:00:00Z', pinned: true,
};
export const BACKUP_C: BackupSummary = {
    id: 'coffer-20261223T020000000Z-0a1b2c3f', sizeBytes: 1_048_576, createdAtUtc: '2026-12-23T02:00:00Z', pinned: false,
    upgradeLabel: 'before upgrade 0.1.0 to 0.2.0',
};

export const SCHEDULE_SET: BackupSchedule = {
    enabled: true, hourLocal: 2, minuteLocal: 0, timezone: 'UTC', lastRunAt: '2026-12-26T02:00:00Z',
    nextRunAt: '2026-12-27T02:00:00Z', lastSuccessAt: '2026-12-26T02:00:00Z', passphraseConfigured: true,
    consecutiveFailures: 0, lastError: null, lastFailureAt: null, disabledReason: null,
};
export const SCHEDULE_UNSET: BackupSchedule = { ...SCHEDULE_SET, enabled: false, passphraseConfigured: false, nextRunAt: null };

export const RETENTION: BackupRetention = { retentionDaily: 14, retentionWeekly: 8, retentionMonthly: 12 };

export const DRIVE_OFF: DriveSyncStatus = {
    enabled: false, connected: false, connectedEmail: null, folderName: null, installId: null,
    lastSyncAt: null, lastSyncStatus: null, lastSyncError: null,
};
export const DRIVE_ON: DriveSyncStatus = {
    enabled: true, connected: true, connectedEmail: 'user-a@example.com', folderName: 'Coffer Backups [a1b2c3d4]',
    installId: 'a1b2c3d4', lastSyncAt: '2026-12-26T02:00:00Z', lastSyncStatus: 'ok', lastSyncError: null,
};

/** The step-up begin answer: the browser prompt itself is mocked in each test file. */
export const STEP_UP_BEGIN = { challengeId: 'challenge-1', assertionOptions: { challenge: 'x' } };

/** The passphrase a reveal answers with. Synthetic. */
export const REVEALED = 'Passphrase-Example-1234';

export interface BackupsRoutes {
    backups?: BackupSummary[];
    schedule?: BackupSchedule;
    retention?: BackupRetention;
    drive?: DriveSyncStatus;
}

/**
 * Stubs `fetch` with every read the Backups page makes, and the step-up ceremony's begin (the
 * writes themselves are each test's own routes: they answer what that test is about).
 */
export function stubBackups({
    backups = [BACKUP_A, BACKUP_B, BACKUP_C],
    schedule = SCHEDULE_SET,
    retention = RETENTION,
    drive = DRIVE_ON,
}: BackupsRoutes = {}): FetchStub {
    return stubFetch()
        .on('GET', /^\/api\/admin\/backups$/, () => backups)
        .on('GET', /^\/api\/admin\/backups\/schedule$/, () => schedule)
        .on('GET', /^\/api\/admin\/backups\/retention$/, () => retention)
        .on('GET', /^\/api\/admin\/backups\/restore\/limits$/, { partSizeBytes: 49 * 1024 * 1024 })
        .on('GET', /^\/api\/admin\/drive-sync$/, () => drive)
        .on('POST', /^\/api\/auth\/step-up\/begin$/, STEP_UP_BEGIN);
}

function queryClient() {
    return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

/** The phone's page, drawn in a router that knows the layout link's address. */
export async function renderPhoneBackups() {
    const client = queryClient();
    const rendered = await renderPage(
        <QueryClientProvider client={client}>
            <BackupsPhone />
        </QueryClientProvider>,
    );
    return { ...rendered, queryClient: client };
}

/** The desktop panel, as its own tests draw it. */
export function renderDesktopBackups() {
    const client = queryClient();
    const rendered = render(
        <QueryClientProvider client={client}>
            <BackupsPanel />
        </QueryClientProvider>,
    );
    return { ...rendered, queryClient: client };
}
