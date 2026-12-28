import { Panel, PanelBody } from '@/components/ui/Panel';
import { cn } from '@/lib/cn';

import { useAboutVersion } from './useAboutVersion';

// About panel (ADR-0044) — installation-wide version info, one row per layer
// (useAboutVersion reads them; the phone draws the same rows as AboutPhone).

export function AboutPanel() {
    const rows = useAboutVersion();

    return (
        <section className="space-y-3">
            <header className="space-y-1">
                <h2 className="text-base font-semibold">About</h2>
                <p className="text-sm text-text-muted">
                    Versions of each layer. Matching UI and API build numbers
                    confirm both were built from the same commit.
                </p>
            </header>
            <Panel>
                <PanelBody>
                    <dl className="flex flex-col gap-2 text-sm">
                        {rows.map((row) => (
                            <VersionRow key={row.label} label={row.label} value={row.value} muted={row.muted} />
                        ))}
                    </dl>
                </PanelBody>
            </Panel>
        </section>
    );
}

function VersionRow({ label, value, muted = false }: {
    label: string;
    value: string;
    muted?: boolean;
}) {
    return (
        <div className="flex items-baseline gap-3">
            <dt className="w-fixed-40px shrink-0 font-medium text-text-muted">{label}</dt>
            <dd className={cn('font-mono text-xs', muted ? 'text-text-subtle' : 'text-text')}>
                {value}
            </dd>
        </div>
    );
}
