import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    ACCENT_IDS,
    ACCENT_STORAGE_KEY,
    applyTheme,
    coerceAccent,
    coerceDensity,
    coerceTheme,
    DEFAULT_ACCENT,
    DEFAULT_DENSITY,
    DEFAULT_THEME,
    DENSITIES,
    DENSITY_IDS,
    DENSITY_STORAGE_KEY,
    readStoredAccent,
    readStoredDensity,
    readStoredTheme,
    setAccent,
    setDensity,
    setTheme,
    THEME_IDS,
    THEME_STORAGE_KEY,
    themeColor,
    THEMES,
} from './theme';

const INDEX_HTML = join(import.meta.dirname, '..', '..', 'index.html');
const THEME_INIT = join(import.meta.dirname, '..', '..', 'public', 'theme-init.js');

afterEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('data-accent');
    document.documentElement.removeAttribute('data-density');
    vi.restoreAllMocks();
});

describe('coerceTheme', () => {
    it('accepts every shipped theme id', () => {
        for (const id of THEME_IDS) expect(coerceTheme(id)).toBe(id);
    });

    it('falls back for absent, stale or hand-edited values', () => {
        for (const bad of [null, undefined, '', 'solarized', 'DARK', 42, {}]) {
            expect(coerceTheme(bad)).toBe(DEFAULT_THEME);
        }
    });
});

describe('readStoredTheme', () => {
    it('reads a stored choice', () => {
        localStorage.setItem(THEME_STORAGE_KEY, 'dark-hc');
        expect(readStoredTheme()).toBe('dark-hc');
    });

    it('returns the default when nothing is stored', () => {
        expect(readStoredTheme()).toBe(DEFAULT_THEME);
    });

    it('survives storage that throws on read', () => {
        // Private windows and some embedded webviews throw on ACCESS, not just
        // on write. A theme preference must never take the page down with it.
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new DOMException('denied', 'SecurityError');
        });
        expect(readStoredTheme()).toBe(DEFAULT_THEME);
    });
});

describe('setTheme', () => {
    it('persists the choice and stamps the attribute the CSS keys off', () => {
        setTheme('dark');
        expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
        expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    });

    it('still applies when the write is refused', () => {
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new DOMException('quota', 'QuotaExceededError');
        });
        setTheme('light-hc');
        expect(document.documentElement.getAttribute('data-theme')).toBe('light-hc');
    });
});

describe('applyTheme', () => {
    it('is idempotent', () => {
        applyTheme('dark');
        applyTheme('dark');
        expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    });
});

describe('the pre-paint script (public/theme-init.js)', () => {
    // A hand-written copy of read-and-apply, because it has to run before the
    // first paint and a module import cannot. Nothing in the build ties the two
    // together, so a theme added here would keep flashing the light theme on load
    // with no error anywhere. These assertions are the only thing holding the copy
    // to the original. It is a file rather than inline in index.html because the
    // CSP allows same-origin scripts only (FU-091).
    const html = readFileSync(THEME_INIT, 'utf8');
    const page = readFileSync(INDEX_HTML, 'utf8');

    it('uses the same storage key as the module', () => {
        expect(html).toContain(`'${THEME_STORAGE_KEY}'`);
    });

    it('knows every theme the module ships', () => {
        for (const id of THEME_IDS) expect(html).toContain(`'${id}'`);
    });

    it('falls back to the same default', () => {
        expect(html).toContain(`var fallback = '${DEFAULT_THEME}'`);
    });

    it('uses the same accent storage key', () => {
        expect(html).toContain(`'${ACCENT_STORAGE_KEY}'`);
    });

    it('knows every accent direction the module ships', () => {
        for (const id of ACCENT_IDS) expect(html).toContain(`'${id}'`);
    });

    it('falls back to the same accent default', () => {
        expect(html).toContain(`var accentFallback = '${DEFAULT_ACCENT}'`);
    });

    it('uses the same density storage key', () => {
        expect(html).toContain(`'${DENSITY_STORAGE_KEY}'`);
    });

    it('knows every density the module ships', () => {
        for (const id of DENSITY_IDS) expect(html).toContain(`'${id}'`);
    });

    it('falls back to the same density default', () => {
        expect(html).toContain(`var densityFallback = '${DEFAULT_DENSITY}'`);
    });

    it('stamps ALL THREE attributes before paint', () => {
        // The stylesheet's pair selectors are compound, so a load that set only
        // data-theme would render the default palette until React mounted —
        // a flash of the wrong colour, not just the wrong theme. Density is the
        // same failure in a different currency: without it the app lays out at
        // the default spacing and then reflows once React mounts, which is a
        // visible jump rather than a flash.
        expect(html).toContain("setAttribute('data-theme'");
        expect(html).toContain("setAttribute('data-accent'");
        expect(html).toContain("setAttribute('data-density'");
    });

    it('is loaded in <head>, blocking, before the stylesheet-dependent app script', () => {
        // Ordering is the whole point: after /src/main.tsx it would still work, but
        // only after a visible flash of the wrong theme. And blocking: async, defer or
        // type=module would let the first paint happen first.
        const tag = '<script src="/theme-init.js"></script>';
        expect(page).toContain(tag);
        expect(page.indexOf(tag)).toBeLessThan(page.indexOf('</head>'));
        expect(page.indexOf(tag)).toBeLessThan(page.indexOf('/src/main.tsx'));
    });
});

describe('index.html under the Content-Security-Policy (FU-091)', () => {
    const page = readFileSync(INDEX_HTML, 'utf8');

    it('has no inline script, which script-src self would refuse', () => {
        for (const match of page.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
            expect(match[1]).toMatch(/\bsrc=/);
            expect(match[2].trim()).toBe('');
        }
    });

    it('loads nothing from another origin', () => {
        // Google Fonts told a third party every time Coffer was opened.
        expect(page).not.toMatch(/(src|href)="(https?:)?\/\//);
    });
});

describe('the accent axis', () => {
    it('accepts every shipped direction and rejects the rest', () => {
        for (const id of ACCENT_IDS) expect(coerceAccent(id)).toBe(id);
        for (const bad of [null, undefined, '', 'violet', 'TEAL', 7, {}]) {
            expect(coerceAccent(bad)).toBe(DEFAULT_ACCENT);
        }
    });

    it('reads, persists and applies independently of the theme', () => {
        setTheme('dark');
        setAccent('rust');
        expect(localStorage.getItem(ACCENT_STORAGE_KEY)).toBe('rust');
        expect(document.documentElement.getAttribute('data-accent')).toBe('rust');
        expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
        expect(readStoredAccent()).toBe('rust');
    });

    it('survives storage that throws on read', () => {
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new DOMException('denied', 'SecurityError');
        });
        expect(readStoredAccent()).toBe(DEFAULT_ACCENT);
    });
});

describe('the density axis', () => {
    it('accepts every shipped level and rejects the rest', () => {
        for (const id of DENSITY_IDS) expect(coerceDensity(id)).toBe(id);
        for (const bad of [null, undefined, '', 'compact', 'COMPRESSED', 3, {}]) {
            expect(coerceDensity(bad)).toBe(DEFAULT_DENSITY);
        }
    });

    it('reads, persists and applies independently of theme and accent', () => {
        setTheme('dark');
        setAccent('rust');
        setDensity('compressed');
        expect(localStorage.getItem(DENSITY_STORAGE_KEY)).toBe('compressed');
        expect(document.documentElement.getAttribute('data-density')).toBe('compressed');
        // The other two axes are untouched — three independent choices, not a
        // combined "appearance" blob.
        expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
        expect(document.documentElement.getAttribute('data-accent')).toBe('rust');
        expect(readStoredDensity()).toBe('compressed');
    });

    it('still applies when the write is refused', () => {
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new DOMException('quota', 'QuotaExceededError');
        });
        setDensity('relaxed');
        expect(document.documentElement.getAttribute('data-density')).toBe('relaxed');
    });

    it('survives storage that throws on read', () => {
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new DOMException('denied', 'SecurityError');
        });
        expect(readStoredDensity()).toBe(DEFAULT_DENSITY);
    });

    it('lists every id exactly once, in id order, each with a label and hint', () => {
        expect(DENSITIES.map((d) => d.id)).toEqual([...DENSITY_IDS]);
        for (const d of DENSITIES) {
            expect(d.label.length).toBeGreaterThan(0);
            expect(d.hint.length).toBeGreaterThan(0);
        }
    });
});

describe('the browser chrome colour (meta theme-color)', () => {
    // An installed app has no address bar: the status bar above it takes the page's
    // theme-color, and a fixed colour would sit on a dark theme as a bright strip. So
    // the meta carries the app's own --color-surface for the current theme x accent.
    // theme-init.js (before paint) and theme.ts (on change) each hold a copy of the
    // table, because the CSS is not readable before it loads; these tests hold both to
    // the CSS the app really ships.
    const STYLES = join(import.meta.dirname, '..', 'styles');
    const INDEX_CSS = readFileSync(join(import.meta.dirname, '..', 'index.css'), 'utf8');
    const GENERATED_CSS = readFileSync(join(STYLES, 'themes.generated.css'), 'utf8');

    /** The --color-surface a theme x accent block declares: teal's are the [data-theme]
     *  blocks of index.css, the other accents' are the pair blocks of the generated CSS. */
    function cssSurface(theme: string, accent: string): string {
        const selector = accent === 'teal'
            ? `\\[data-theme="${theme}"\\]`
            : `\\[data-theme="${theme}"\\]\\[data-accent="${accent}"\\]`;
        const source = accent === 'teal' ? INDEX_CSS : GENERATED_CSS;
        const block = new RegExp(`^${selector}\\s*\\{([^}]*)\\}`, 'm').exec(source);
        expect(block, `${theme} x ${accent} block`).not.toBeNull();
        const surface = /--color-surface:\s*(#[0-9a-fA-F]{6})\s*;/.exec(block![1]!);
        expect(surface, `${theme} x ${accent} --color-surface`).not.toBeNull();
        return surface![1]!.toLowerCase();
    }

    function metaContent(): string | null {
        return document.head.querySelector('meta[name="theme-color"]')?.getAttribute('content') ?? null;
    }

    /** Runs the real public/theme-init.js, as the browser does, against the document. */
    function runPrePaintScript(): void {
        (0, eval)(readFileSync(THEME_INIT, 'utf8'));
    }

    beforeEach(() => {
        document.head.insertAdjacentHTML('beforeend', '<meta name="theme-color" content="#ffffff">');
    });

    afterEach(() => {
        document.head.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.remove());
    });

    it('has a colour for every theme x accent, equal to that pair\'s --color-surface', () => {
        for (const theme of THEME_IDS) {
            for (const accent of ACCENT_IDS) {
                expect(themeColor(theme, accent), `${theme} x ${accent}`).toBe(cssSurface(theme, accent));
            }
        }
    });

    it('is set before paint by theme-init.js, to the same colour, for every pair', () => {
        for (const theme of THEME_IDS) {
            for (const accent of ACCENT_IDS) {
                localStorage.setItem(THEME_STORAGE_KEY, theme);
                localStorage.setItem(ACCENT_STORAGE_KEY, accent);
                document.head.querySelector('meta[name="theme-color"]')!.setAttribute('content', '#123456');
                runPrePaintScript();
                expect(metaContent(), `${theme} x ${accent}`).toBe(cssSurface(theme, accent));
            }
        }
    });

    it('is the light default in theme-init.js when nothing is stored or storage throws', () => {
        document.head.querySelector('meta[name="theme-color"]')!.setAttribute('content', '#123456');
        runPrePaintScript();
        expect(metaContent()).toBe(themeColor(DEFAULT_THEME, DEFAULT_ACCENT));

        document.head.querySelector('meta[name="theme-color"]')!.setAttribute('content', '#123456');
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new DOMException('denied', 'SecurityError');
        });
        runPrePaintScript();
        expect(metaContent()).toBe(themeColor(DEFAULT_THEME, DEFAULT_ACCENT));
    });

    it('follows setTheme and setAccent, in either order', () => {
        setTheme('dark');
        expect(metaContent()).toBe(cssSurface('dark', 'teal'));
        setAccent('rust');
        expect(metaContent()).toBe(cssSurface('dark', 'rust'));
        setTheme('dark-hc');
        expect(metaContent()).toBe(cssSurface('dark-hc', 'rust'));
        setAccent('indigo');
        expect(metaContent()).toBe(cssSurface('dark-hc', 'indigo'));
        setTheme('light');
        expect(metaContent()).toBe(cssSurface('light', 'indigo'));
    });

    it('still follows when the write to storage is refused', () => {
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new DOMException('quota', 'QuotaExceededError');
        });
        setTheme('dark');
        expect(metaContent()).toBe(cssSurface('dark', 'teal'));
    });

    it('does nothing, and does not throw, on a page with no theme-color meta', () => {
        document.head.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.remove());
        expect(() => setTheme('dark')).not.toThrow();
        expect(metaContent()).toBeNull();
    });

    it('is the one the manifest names as its static fallback for the default pair', () => {
        const manifest = JSON.parse(
            readFileSync(join(import.meta.dirname, '..', '..', 'public', 'manifest.webmanifest'), 'utf8'),
        ) as { theme_color: string };
        expect(manifest.theme_color).toBe(themeColor(DEFAULT_THEME, DEFAULT_ACCENT));
    });
});

describe('THEMES', () => {
    it('lists every id exactly once, in id order', () => {
        expect(THEMES.map((t) => t.id)).toEqual([...THEME_IDS]);
    });

    it('gives each theme a label and a hint', () => {
        for (const t of THEMES) {
            expect(t.label.length).toBeGreaterThan(0);
            expect(t.hint.length).toBeGreaterThan(0);
        }
    });
});
