import type { ReactNode } from 'react';

import { VIEWBOX } from '@/components/chart/ChartFrame';

/**
 * What a line chart draws its marks in when a tap selects (ADR-0135): a transparent rectangle over the
 * whole plot, so a tap anywhere on it is heard and not only one on a line's thin band, and a handler for
 * a pointer's release that says where along the plot's width it landed, in the chart's own viewBox units.
 * Any pointer is heard, a mouse and a pen as well as a finger: a chart given `onSelect` draws no hover, so
 * a click is the one way a mouse reaches a period. A chart draws this layer only when it is given
 * `onSelect`, so without it its markup is the desktop's, byte for byte.
 */
export function TouchSelectLayer({ onTap, children }: {
    /** `at` is the tap's place along the plot, 0 to the viewBox's width. */
    onTap: (at: number) => void;
    children: ReactNode;
}) {
    return (
        <g
            data-touch-select=""
            onPointerUp={(e) => {
                const box = e.currentTarget.ownerSVGElement?.getBoundingClientRect();
                if (!box || box.width === 0) return;
                onTap(((e.clientX - box.left) / box.width) * VIEWBOX.width);
            }}
        >
            <rect x={0} y={0} width={VIEWBOX.width} height={VIEWBOX.height} className="fill-transparent" />
            {children}
        </g>
    );
}
