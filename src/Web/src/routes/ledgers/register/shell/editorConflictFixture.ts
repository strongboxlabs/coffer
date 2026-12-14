import type { EditorConflict, GuardArgs, Guarded } from './useTransactionConflict';

/**
 * For tests that mount the investment editor on its own, outside a register: a conflict
 * handle whose window shows every header at version 1 and whose guard sends once, with no
 * dialog. Tests of the conflict dialog itself use the real hook through a register page.
 */
export const editorConflictFixture: EditorConflict = {
    guard: async <T>(args: GuardArgs<T>): Promise<Guarded<T>> => ({
        discarded: false,
        value: await args.send(args.version, args.merge?.fromVersion),
    }),
    versionOf: () => 1,
    windowVersionOf: () => 1,
    labels: { accountName: () => '', securityName: () => '' },
};
