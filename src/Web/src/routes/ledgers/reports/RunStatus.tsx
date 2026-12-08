/**
 * A report's run, said politely: "Running…" while a run is out, then that the report
 * is ready. Both report views draw it where their body starts.
 *
 * ONE REGION, THERE FROM THE FIRST RUN. A live region that mounts already filled is
 * often not announced, so this one stays mounted and only its text changes: a screen
 * reader hears a run start and end. Its text changes only then, so a re-render of the
 * view says nothing again.
 *
 * Between runs it is for screen readers alone; while a run is out it is the line the
 * body shows. A failed run says nothing here, as its alert speaks for it.
 */
export function RunStatus({ running, failed }: { running: boolean; failed: boolean }) {
    return (
        <p role="status" className={running ? 'text-xs text-text-muted' : 'sr-only'}>
            {running ? 'Running…' : failed ? '' : 'Report ready.'}
        </p>
    );
}
