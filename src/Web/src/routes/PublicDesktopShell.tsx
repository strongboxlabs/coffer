import type { ReactNode } from 'react';

import { BrandHeader } from '@/components/ui/BrandHeader';
import { Panel, PanelBody } from '@/components/ui/Panel';

/**
 * The desktop drawing's frame of a page with no account yet (sign-in, recovery-code sign-in,
 * first-run setup, an invite, the consent page): the page's one `<main>`, the brand mark, and the
 * card. The pages' card bodies are drawn without it, so the phone's `PublicPhoneFrame` mounts the
 * same bodies in its own frame (ADR-0135). `wide` is the setup result, which is the page itself
 * and not a centred card; `bodyClassName` is the card body's own spacing, from `PUBLIC_CARD_BODY`.
 */
export function PublicDesktopShell({
    wide = false,
    bodyClassName,
    children,
}: {
    wide?: boolean;
    bodyClassName?: string;
    children: ReactNode;
}) {
    return (
        <main
            className={
                wide
                    ? 'mx-auto max-w-xl px-6 py-12'
                    : 'mx-auto flex min-h-dvh max-w-md flex-col justify-center px-6 py-12'
            }
        >
            <BrandHeader />
            <Panel>
                <PanelBody className={bodyClassName}>{children}</PanelBody>
            </Panel>
        </main>
    );
}
