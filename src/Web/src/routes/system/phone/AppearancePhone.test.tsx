import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { LAYOUT_STORAGE_KEY, writeLayoutPreference } from '@/lib/layoutMode';
import { ACCENT_STORAGE_KEY, DENSITY_STORAGE_KEY, THEME_STORAGE_KEY } from '@/lib/theme';

import { renderPage } from '../../ledgers/phone/pagePiecesTestKit';
import { AppearancePhone } from './AppearancePhone';

// System, Appearance on a phone (ADR-0135 D1): the desktop panel's staged axes and live Layout control
// over the same drafts, drawn as option cards with a dock while a draft is unsaved.

const TRAIL = [{ label: 'System', to: { to: '/system' as const } }, { label: 'Appearance' }];

afterEach(() => {
    writeLayoutPreference('auto');
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('data-accent');
    document.documentElement.removeAttribute('data-density');
});

const root = () => document.documentElement;
const previews = (container: HTMLElement) => container.querySelectorAll('span[data-theme][data-accent][data-density]');

describe('AppearancePhone', () => {
    it('offers every theme, colour and density as a radio, in a 44px row with its preview under it', async () => {
        await renderPage(<AppearancePhone trail={TRAIL} onBack={() => {}} />);

        expect(screen.getAllByRole('radio')).toHaveLength(10);
        const dark = screen.getByRole('radio', { name: /^dark$/i });
        const card = dark.closest('label')!;
        // The radio row, then the preview, both inside the one label that takes the tap.
        expect(card.querySelector('.min-h-control-44px')).not.toBeNull();
        expect(card.querySelector('span[data-theme][data-accent][data-density]')).not.toBeNull();
        expect(screen.getByRole('radio', { name: /^dark$/i })).toHaveAccessibleDescription(/\S/);
    });

    it('starts on the defaults, and says it is up to date with no dock', async () => {
        await renderPage(<AppearancePhone trail={TRAIL} onBack={() => {}} />);

        expect(screen.getByRole('radio', { name: /^light$/i })).toBeChecked();
        expect(screen.getByRole('radio', { name: /^teal$/i })).toBeChecked();
        expect(screen.getByRole('radio', { name: /^regular$/i })).toBeChecked();
        expect(screen.getByText('Up to date.')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
    });

    it('docks Cancel and Save while a draft differs, and applies nothing on selection', async () => {
        const user = userEvent.setup();
        localStorage.setItem(THEME_STORAGE_KEY, 'light');
        await renderPage(<AppearancePhone trail={TRAIL} onBack={() => {}} />);
        // Anchor on the applied state before the tap, so the assertions after it cannot pass on nothing.
        expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');

        await user.click(screen.getByRole('radio', { name: /^dark$/i }));

        expect(screen.getByRole('radio', { name: /^dark$/i })).toBeChecked();
        expect(screen.getByText('Not saved yet — the previews show what you would get.')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
        expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
        expect(screen.queryByText('Up to date.')).toBeNull();
        expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
        expect(root().getAttribute('data-theme')).not.toBe('dark');
    });

    it('Save applies all three axes together and takes the dock away', async () => {
        const user = userEvent.setup();
        await renderPage(<AppearancePhone trail={TRAIL} onBack={() => {}} />);

        await user.click(screen.getByRole('radio', { name: /^dark$/i }));
        await user.click(screen.getByRole('radio', { name: /^rust$/i }));
        await user.click(screen.getByRole('radio', { name: /^compressed$/i }));
        expect(root().getAttribute('data-theme')).not.toBe('dark');

        await user.click(screen.getByRole('button', { name: 'Save' }));

        expect(root().getAttribute('data-theme')).toBe('dark');
        expect(root().getAttribute('data-accent')).toBe('rust');
        expect(root().getAttribute('data-density')).toBe('compressed');
        expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
        expect(localStorage.getItem(ACCENT_STORAGE_KEY)).toBe('rust');
        expect(localStorage.getItem(DENSITY_STORAGE_KEY)).toBe('compressed');
        expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
        expect(screen.getByText('Up to date.')).toBeInTheDocument();
    });

    it('Cancel drops the draft, leaves the applied choice alone and takes the dock away', async () => {
        const user = userEvent.setup();
        localStorage.setItem(THEME_STORAGE_KEY, 'light-hc');
        await renderPage(<AppearancePhone trail={TRAIL} onBack={() => {}} />);

        await user.click(screen.getByRole('radio', { name: /^dark$/i }));
        await user.click(screen.getByRole('button', { name: 'Cancel' }));

        expect(screen.getByRole('radio', { name: /light high contrast/i })).toBeChecked();
        expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light-hc');
        expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
        expect(screen.getByText('Up to date.')).toBeInTheDocument();
    });

    it('carries all three attributes on one preview element, and a selection moves no preview', async () => {
        const user = userEvent.setup();
        const { container } = await renderPage(<AppearancePhone trail={TRAIL} onBack={() => {}} />);
        const snapshot = () => [...previews(container)].map((el) => [
            el.getAttribute('data-theme'), el.getAttribute('data-accent'), el.getAttribute('data-density'),
        ].join('/'));

        const before = snapshot();
        expect(before).toHaveLength(10);
        for (const el of previews(container)) {
            expect(el.getAttribute('data-theme')).toBeTruthy();
            expect(el.getAttribute('data-accent')).toBeTruthy();
            expect(el.getAttribute('data-density')).toBeTruthy();
        }

        for (const name of [/^dark$/i, /^rust$/i, /^compressed$/i]) {
            await user.click(screen.getByRole('radio', { name }));
            expect(snapshot()).toEqual(before);
        }
    });

    it('gives each axis a preview that varies only that axis', async () => {
        await renderPage(<AppearancePhone trail={TRAIL} onBack={() => {}} />);
        const cardFor = (name: RegExp) =>
            screen.getByRole('radio', { name }).closest('label')!.querySelector('span[data-density]')!;

        expect(cardFor(/^dark$/i).getAttribute('data-theme')).toBe('dark');
        expect(cardFor(/^dark$/i).getAttribute('data-accent')).toBe('teal');
        expect(cardFor(/^rust$/i).getAttribute('data-accent')).toBe('rust');
        expect(cardFor(/^rust$/i).getAttribute('data-theme')).toBe('light');
        expect(cardFor(/^compressed$/i).getAttribute('data-density')).toBe('compressed');
        expect(cardFor(/^compressed$/i).getAttribute('data-theme')).toBe('light');
    });

    describe('the Layout control', () => {
        const layoutButton = (name: string) =>
            within(screen.getByRole('group', { name: 'Layout' })).getByRole('button', { name });

        it('offers Automatic, Desktop and Phone as one 44px segmented control', async () => {
            await renderPage(<AppearancePhone trail={TRAIL} onBack={() => {}} />);
            const group = screen.getByRole('group', { name: 'Layout' });
            expect(within(group).getAllByRole('button').map((b) => b.textContent))
                .toEqual(['Automatic', 'Desktop', 'Phone']);
            expect(layoutButton('Automatic')).toHaveAttribute('aria-pressed', 'true');
            expect(layoutButton('Automatic').className).toMatch(/h-control-44px/);
        });

        it('stores the choice at once without Save, and leaves the dock out', async () => {
            const user = userEvent.setup();
            await renderPage(<AppearancePhone trail={TRAIL} onBack={() => {}} />);
            expect(localStorage.getItem(LAYOUT_STORAGE_KEY)).toBeNull();

            await user.click(layoutButton('Phone'));
            expect(localStorage.getItem(LAYOUT_STORAGE_KEY)).toBe('phone');
            expect(layoutButton('Phone')).toHaveAttribute('aria-pressed', 'true');
            expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();

            await user.click(layoutButton('Desktop'));
            expect(localStorage.getItem(LAYOUT_STORAGE_KEY)).toBe('desktop');

            await user.click(layoutButton('Automatic'));
            expect(localStorage.getItem(LAYOUT_STORAGE_KEY)).toBeNull();
        });
    });

    it('draws the back chevron and the System / Appearance trail, and Back runs the page handler', async () => {
        const user = userEvent.setup();
        const onBack = vi.fn();
        await renderPage(<AppearancePhone trail={TRAIL} onBack={onBack} />);

        expect(screen.getByRole('heading', { level: 1, name: 'Appearance' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'System' })).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Back' }));
        expect(onBack).toHaveBeenCalledTimes(1);
    });
});
