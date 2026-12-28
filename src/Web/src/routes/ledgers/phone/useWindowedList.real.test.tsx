import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

import { WindowedList, useWindowedList } from './useWindowedList';

// The library itself, not the setup's stand-in that draws every row: a long list is not put in
// the DOM whole. jsdom has no layout, so the rows drawn are the library's `initialItemCount`
// (what it draws before it can measure); the point held here is that the windower hands the
// library the rows to window, and does not draw them itself.

vi.mock('react-virtuoso', async () => vi.importActual('react-virtuoso'));

type Row = { id: string };

const MANY: Row[] = Array.from({ length: 2500 }, (_, i) => ({ id: `price-${i}` }));

function Host({ initialRowCount }: { initialRowCount?: number }) {
    const { scrollParent, scrollRef } = useWindowedList();
    return (
        <div ref={scrollRef} style={{ height: 600, overflow: 'auto' }}>
            <WindowedList
                rows={MANY}
                getRowKey={(r) => r.id}
                renderRow={(r) => <p>{r.id}</p>}
                scrollParent={scrollParent}
                initialRowCount={initialRowCount}
            />
        </div>
    );
}

describe('WindowedList over the real library', () => {
    it('draws the rows it is told to start with, not the 2,500 it holds', () => {
        render(<Host initialRowCount={12} />);

        const drawn = screen.getAllByRole('paragraph');
        expect(drawn.length).toBeGreaterThan(0);
        expect(drawn.length).toBeLessThanOrEqual(12);
        expect(screen.getByText('price-0')).toBeInTheDocument();
        expect(screen.queryByText('price-2499')).toBeNull();
    });
});
