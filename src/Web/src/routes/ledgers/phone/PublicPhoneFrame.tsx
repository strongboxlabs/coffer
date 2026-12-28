import type { ReactNode } from 'react';

import { BrandHeader } from '@/components/ui/BrandHeader';
import { Panel, PanelBody } from '@/components/ui/Panel';
import { cn } from '@/lib/cn';

import { PhoneFieldScope } from './PhoneFieldScope';
import { PublicPhoneContext } from './usePublicPhone';

/**
 * The frame of a page with no account, no ledger and no rail on a phone (sign-in, recovery-code
 * sign-in, first-run setup, an invite, the consent page; ADR-0135): the brand mark and "Coffer"
 * under the device's top inset, then the desktop's card, full width less 16px of margin. The card
 * starts at the top and is not centred, so the on-screen keyboard never covers the button under the
 * field being typed in; no Menu is drawn, as nothing here has a ledger to go to.
 *
 * The card's body draws under `PhoneFieldScope`, so a field is 48px with 16px text (iOS zooms the
 * page on focus into anything smaller). `bodyClassName` is the card body's own spacing (the forms'
 * `space-y-5` by default). `element="div"` for a page drawn inside a shell that already has its
 * `main`.
 */
export function PublicPhoneFrame({
    bodyClassName,
    element: Element = 'main',
    children,
}: {
    bodyClassName?: string;
    element?: 'main' | 'div';
    children: ReactNode;
}) {
    return (
        <PublicPhoneContext.Provider value>
            <PhoneFieldScope>
                <Element className="min-h-dvh pl-safe pr-safe pt-safe">
                    <div className="px-4 pb-4 pt-8">
                        <BrandHeader />
                        <Panel>
                            <PanelBody className={cn(bodyClassName ?? 'space-y-5')}>{children}</PanelBody>
                        </Panel>
                    </div>
                    <div className="pb-safe" />
                </Element>
            </PhoneFieldScope>
        </PublicPhoneContext.Provider>
    );
}
