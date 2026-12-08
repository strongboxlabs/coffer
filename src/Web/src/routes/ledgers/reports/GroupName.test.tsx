import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';

import { GroupName } from './GroupName';

// On screen a path's parents give way first and the leaf survives (GroupName's doc). On
// paper the same name wraps instead of being cut (index.css's print rules), and it must
// wrap where a reader would break it, after a separator, never inside a word: the name
// is laid out as one run of text there, with a break opportunity after each "/".
describe('GroupName on paper', () => {
    it('offers a line break after each separator, and only there', () => {
        const { container } = render(
            <GroupName parts={{ parents: ['Parent A', 'Parent B'], leaf: 'Child C' }} />,
        );
        const path = container.querySelector('[data-group-path]')!;
        expect(path).toHaveTextContent(/^Parent A\/Parent B\/Child C$/);
        // A <wbr> follows each separator and nothing else.
        const before = Array.from(path.querySelectorAll('wbr')).map((wbr) => wbr.previousSibling?.textContent ?? '');
        expect(before).toHaveLength(2);
        for (const text of before) expect(text.endsWith('/')).toBe(true);
    });

    it('keeps the title the whole name', () => {
        const { container } = render(<GroupName parts={{ parents: ['Parent A'], leaf: 'Child C' }} />);
        expect(container.querySelector('[data-group-path]')).toHaveAttribute('title', 'Parent A/Child C');
    });
});
