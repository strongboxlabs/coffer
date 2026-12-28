import { cn } from '@/lib/cn';

import { SENTINEL_CLASS, sentinelMarker } from '../../shell/registerSentinels';

/**
 * An edge marker of the phone's list: the register's own (its words in small capitals
 * between box-drawing rules, on its band), at the phone's 13px.
 */
export function PhoneSentinel({ text }: { text: string }) {
    return (
        <div role="presentation" className={cn(SENTINEL_CLASS, 'text-[0.8125rem]')}>
            {sentinelMarker(text)}
        </div>
    );
}
