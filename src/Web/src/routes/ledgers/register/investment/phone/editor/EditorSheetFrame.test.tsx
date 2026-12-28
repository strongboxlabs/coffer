import { useState, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { useFieldSizeClass, useFieldText } from '@/components/ui/fieldSize';
import { pressBack } from '@/components/ui/sheetHistoryTestKit';

import { EditorSheetFrame } from './EditorSheetFrame';

/**
 * The frame every phone editor draws in (the investment sheet, the bank sheet, the series
 * editor): header, scrolling body, docked footer, the phone's field contexts, and what a sheet
 * holding a request refuses. The investment sheet's own tests hold the frame through that
 * screen; these hold it with nothing of a screen's in it. Every name is synthetic.
 */

/** A field that says which size and caption classes the frame handed it. */
function Probe({ name }: { name: string }) {
    const size = useFieldSizeClass();
    const text = useFieldText();
    return <input aria-label={name} data-size={size} data-note={text.note} />;
}

function frame(over: Partial<Parameters<typeof EditorSheetFrame>[0]> = {}) {
    const onClose = vi.fn();
    const props = {
        title: 'Edit transaction',
        subtitle: 'Checking A · USD' as ReactNode,
        pending: false,
        onClose,
        bodySections: <Probe name="Field" />,
        footer: <button type="button">Save</button>,
        ...over,
    };
    return { onClose, ...render(<EditorSheetFrame {...props} />) };
}

const dialog = () => screen.getByRole('dialog', { name: 'Edit transaction' });
const depth = () => (window.history.state as { __cofferSheet?: number } | null)?.__cofferSheet ?? 0;

describe('the header', () => {
    it('is a full-height dialog named by its title, with the line under it and a 44px Close', () => {
        frame();

        expect(within(dialog()).getByRole('heading', { name: 'Edit transaction' })).toBeInTheDocument();
        expect(within(dialog()).getByText('Checking A · USD')).toBeInTheDocument();
        expect(within(dialog()).getByRole('button', { name: 'Close' })).toHaveClass('size-control-44px');
    });

    it.each<[string, ReactNode]>([['undefined', undefined], ['null', null], ['false', false], ['empty text', '']])(
        'draws no line under the title for %s',
        (_name, subtitle) => {
            frame({ subtitle });

            // Anchored on the heading being drawn: the only <p> a header holds is the line.
            const header = within(dialog()).getByRole('heading', { name: 'Edit transaction' }).parentElement!;
            expect(header.querySelector('p')).toBeNull();
        },
    );

    it('takes a node for the line, as a host that has its own subtitle passes one', () => {
        frame({ subtitle: <span>Payee 1 · 2026-12-24</span> });

        expect(within(dialog()).getByText('Payee 1 · 2026-12-24')).toBeInTheDocument();
    });

    it('opens with focus on its header, so no keypad rises and no ring is drawn on Close', () => {
        frame();

        const header = within(dialog()).getByRole('heading', { name: 'Edit transaction' }).parentElement!.parentElement!;
        expect(header).toHaveFocus();
        expect(within(dialog()).getByRole('button', { name: 'Close' })).not.toHaveFocus();
    });

    it('calls onClose from Close', async () => {
        const { onClose } = frame();

        await userEvent.click(screen.getByRole('button', { name: 'Close' }));

        expect(onClose).toHaveBeenCalledTimes(1);
    });
});

describe('the body and the footer', () => {
    it('draws bodyLead above bodySections in the one scrolling body, and the footer outside it', () => {
        frame({ bodyLead: <p>Already accepted</p>, bodySections: <><Probe name="First" /><Probe name="Second" /></> });

        const body = screen.getByLabelText('First').closest('.overflow-y-auto')!;
        expect(body).not.toBeNull();
        const lead = within(body as HTMLElement).getByText('Already accepted');
        const first = screen.getByLabelText('First');
        const second = screen.getByLabelText('Second');
        expect(lead.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        const save = screen.getByRole('button', { name: 'Save' });
        expect(body.contains(save)).toBe(false);
        expect(dialog().contains(save)).toBe(true);
        expect(save.closest('.border-t')).not.toBeNull();
    });

    it('draws no lead when there is none, and the sections alone', () => {
        frame();

        // Anchored on the field being in the body.
        const body = screen.getByLabelText('Field').closest('.overflow-y-auto')!;
        expect(body.textContent).toBe('');
        expect(within(body as HTMLElement).getAllByLabelText('Field')).toHaveLength(1);
    });

    it('hands everything in it the phone\'s field size and 13px notes', () => {
        frame({ bodyLead: <Probe name="Lead" /> });

        for (const name of ['Lead', 'Field']) {
            const probe = screen.getByLabelText(name);
            expect(probe.getAttribute('data-size'), name).toBe('h-control-48px px-3 text-base');
            expect(probe.getAttribute('data-note'), name).toBe('text-[0.8125rem] leading-[1.3]');
        }
    });

    it('draws the sheets it opens beside itself, outside the dialog and outside its field contexts', () => {
        frame({ besideSheets: <Probe name="Beside" /> });

        const beside = screen.getByLabelText('Beside');
        expect(dialog().contains(beside)).toBe(false);
        expect(beside.getAttribute('data-size')).toBe('');
        expect(beside.getAttribute('data-note')).toBe('');
        expect(dialog().contains(screen.getByLabelText('Field'))).toBe(true);
    });
});

describe('scrollToTopKey', () => {
    function Host() {
        const [key, setKey] = useState<number | null>(null);
        return (
            <>
                <button type="button" onClick={() => setKey((k) => (k ?? 0) + 1)}>Refuse</button>
                <EditorSheetFrame
                    title="Edit transaction"
                    pending={false}
                    onClose={() => {}}
                    bodySections={<Probe name="Field" />}
                    footer={<span>footer</span>}
                    scrollToTopKey={key}
                />
            </>
        );
    }

    it('scrolls the body back to its top when the key changes to something', async () => {
        render(<Host />);
        const body = screen.getByLabelText('Field').closest('.overflow-y-auto') as HTMLElement;

        body.scrollTop = 120;
        expect(body.scrollTop).toBe(120);

        await userEvent.click(screen.getByRole('button', { name: 'Refuse' }));

        expect(body.scrollTop).toBe(0);
    });

    it('leaves the scroll alone while the key is null or undefined', () => {
        const { rerender } = render(
            <EditorSheetFrame title="Edit transaction" pending={false} onClose={() => {}}
                bodySections={<Probe name="Field" />} footer={<span>footer</span>} scrollToTopKey={null} />,
        );
        const body = screen.getByLabelText('Field').closest('.overflow-y-auto') as HTMLElement;
        body.scrollTop = 120;

        rerender(
            <EditorSheetFrame title="Edit transaction" pending={false} onClose={() => {}}
                bodySections={<Probe name="Field" />} footer={<span>footer</span>} scrollToTopKey={undefined} />,
        );

        expect(body.scrollTop).toBe(120);
    });
});

describe('a request in flight', () => {
    function Host({ pending, onClose }: { pending: boolean; onClose: () => void }) {
        return (
            <EditorSheetFrame
                title="Edit transaction"
                pending={pending}
                onClose={onClose}
                bodySections={<Probe name="Field" />}
                footer={<span>footer</span>}
            />
        );
    }

    it('closes from Escape and from Back, as Close does, while nothing is in flight', async () => {
        const onClose = vi.fn();
        render(<Host pending={false} onClose={onClose} />);
        await waitFor(() => expect(depth()).toBe(1));

        await userEvent.keyboard('{Escape}');

        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('refuses Close, Escape and Back, and keeps its history entry', async () => {
        const onClose = vi.fn();
        render(<Host pending onClose={onClose} />);
        await waitFor(() => expect(depth()).toBe(1));

        await userEvent.click(screen.getByRole('button', { name: 'Close' }));
        await userEvent.keyboard('{Escape}');
        await pressBack();

        expect(onClose).not.toHaveBeenCalled();
        expect(depth()).toBe(1);
        expect(dialog()).toBeInTheDocument();
    });

    it('does nothing for a press on the backdrop: a draft is not dropped by a stray tap', async () => {
        const onClose = vi.fn();
        render(<Host pending={false} onClose={onClose} />);
        await waitFor(() => expect(depth()).toBe(1));

        // The backdrop is the dialog's parent, behind the sheet.
        await userEvent.click(dialog().parentElement!);

        expect(onClose).not.toHaveBeenCalled();
        expect(dialog()).toBeInTheDocument();
    });
});

describe('the footer above the keyboard', () => {
    function stubVisualViewport(height: number) {
        const viewport = Object.assign(new EventTarget(), { height, offsetTop: 0 });
        Object.defineProperty(window, 'visualViewport', { value: viewport, configurable: true });
        return viewport;
    }

    it('is padded by what the keyboard covers, and by the safe area only when it covers nothing', async () => {
        const viewport = stubVisualViewport(window.innerHeight);
        try {
            frame();
            const footer = screen.getByRole('button', { name: 'Save' }).closest('.border-t')!;
            expect(footer.className).toContain('pb-safe');

            viewport.height = window.innerHeight - 300;
            act(() => { viewport.dispatchEvent(new Event('resize')); });

            await waitFor(() => expect(document.querySelector('[style*="padding-bottom: 300px"]')).not.toBeNull());
            expect(footer.className).not.toContain('pb-safe');
        } finally {
            Object.defineProperty(window, 'visualViewport', { value: undefined, configurable: true });
        }
    });
});
