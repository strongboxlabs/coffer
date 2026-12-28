import { createElement, forwardRef, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';

import { WindowedList, useWindowedList } from './useWindowedList';

// What the windower hands the library, and when it draws. The test setup's `react-virtuoso`
// stand-in draws every row it is given, so it is replaced here by one that records its props:
// jsdom cannot lay out, so what is windowed is held in `useWindowedList.real.test.tsx`.

const seen = vi.hoisted(() => ({ props: null as Record<string, unknown> | null }));

vi.mock('react-virtuoso', () => ({
    Virtuoso: forwardRef<unknown, Record<string, unknown>>((props) => {
        seen.props = props;
        const data = (props.data ?? []) as unknown[];
        const itemContent = props.itemContent as (i: number, row: unknown) => ReactNode;
        const key = props.computeItemKey as (i: number, row: unknown) => string;
        return createElement(
            'div',
            { 'data-testid': 'virtuoso' },
            data.map((row, i) => createElement('div', { key: key(i, row), 'data-index': i }, itemContent(i, row))),
        );
    }),
}));

type Row = { id: string; text: string };

const ROWS: Row[] = [
    { id: 'h1', text: 'Heading 1' },
    { id: 'c1', text: 'Card 1' },
    { id: 'c2', text: 'Card 2' },
];

function Host({ rows = ROWS }: { rows?: readonly Row[] }) {
    const { scrollParent, scrollRef } = useWindowedList();
    return (
        <div ref={scrollRef} data-testid="scroller">
            <WindowedList
                rows={rows}
                getRowKey={(r) => r.id}
                renderRow={(r, i) => <p>{`${i}:${r.text}`}</p>}
                scrollParent={scrollParent}
            />
        </div>
    );
}

describe('WindowedList', () => {
    it('draws each row through renderRow with its place in the list, once the scroll container exists', () => {
        render(<Host />);

        const list = screen.getByTestId('virtuoso');
        expect(within(list).getAllByRole('paragraph').map((p) => p.textContent))
            .toEqual(['0:Heading 1', '1:Card 1', '2:Card 2']);
    });

    it('draws nothing while there is no scroll container to window against', () => {
        render(
            <div>
                <p>anchor</p>
                <WindowedList rows={ROWS} getRowKey={(r) => r.id} renderRow={(r) => <p>{r.text}</p>} scrollParent={null} />
            </div>,
        );

        expect(screen.getByText('anchor')).toBeInTheDocument();
        expect(screen.queryByTestId('virtuoso')).toBeNull();
        expect(screen.queryByText('Card 1')).toBeNull();
    });

    it('scrolls with the page: the scroll container is the page\'s, with a margin past each edge in pixels', () => {
        render(<Host />);

        expect(seen.props!.customScrollParent).toBe(screen.getByTestId('scroller'));
        expect(seen.props!.increaseViewportBy).toEqual({ top: 400, bottom: 400 });
    });

    it('keys rows by the caller\'s key, so a row keeps its place when rows come and go around it', () => {
        const { rerender } = render(<Host />);
        const card2 = screen.getByText('2:Card 2').parentElement;

        rerender(<Host rows={[{ id: 'c0', text: 'Card 0' }, ...ROWS]} />);

        expect(screen.getByText('3:Card 2').parentElement).toBe(card2);
    });

    it('sets no bound on the rows it is given', () => {
        const many = Array.from({ length: 5000 }, (_, i) => ({ id: `r${i}`, text: `Row ${i}` }));
        render(<Host rows={many} />);

        expect((seen.props!.data as unknown[]).length).toBe(5000);
        expect(seen.props).not.toHaveProperty('totalCount');
    });
});
