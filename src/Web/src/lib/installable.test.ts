import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * Coffer is installable from a browser (the "install app" / "add to home screen" entry).
 * The manifest is a static file, so what it promises is checked here: that it is JSON,
 * that it carries the fields the install depends on, and that every file it names is
 * really in public/ and so in the build. A manifest naming an icon that is not there
 * makes the browser refuse the install with no error anywhere.
 */
const PUBLIC = join(import.meta.dirname, '..', '..', 'public');
const INDEX_HTML = join(import.meta.dirname, '..', '..', 'index.html');

interface ManifestIcon {
    src: string;
    sizes: string;
    type: string;
    purpose?: string;
}

interface Manifest {
    id: string;
    name: string;
    short_name: string;
    start_url: string;
    scope: string;
    display: string;
    orientation?: string;
    background_color: string;
    theme_color: string;
    icons: ManifestIcon[];
}

const manifest = JSON.parse(readFileSync(join(PUBLIC, 'manifest.webmanifest'), 'utf8')) as Manifest;

/** Width and height of a PNG, from its IHDR chunk. */
function pngSize(path: string): { width: number; height: number } {
    const bytes = readFileSync(path);
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

describe('public/manifest.webmanifest', () => {
    it('carries the approved identity and display fields', () => {
        expect(manifest.id).toBe('/');
        expect(manifest.name).toBe('Coffer');
        expect(manifest.short_name).toBe('Coffer');
        expect(manifest.start_url).toBe('/launch');
        expect(manifest.scope).toBe('/');
        expect(manifest.display).toBe('standalone');
        expect(manifest.background_color).toBe('#f8fafc');
        expect(manifest.theme_color).toBe('#ffffff');
    });

    it('does not lock the orientation', () => {
        expect(manifest).not.toHaveProperty('orientation');
    });

    it('names an any and a maskable icon at 192 and 512, and no monochrome one', () => {
        const have = manifest.icons.map((i) => `${i.purpose}:${i.sizes}`).sort();
        expect(have).toEqual(['any:192x192', 'any:512x512', 'maskable:192x192', 'maskable:512x512']);
    });

    it('names only icons that exist in public/, at the size and type it claims', () => {
        for (const icon of manifest.icons) {
            expect(icon.type).toBe('image/png');
            expect(icon.src.startsWith('/')).toBe(true);
            const file = join(PUBLIC, icon.src);
            expect(existsSync(file), icon.src).toBe(true);
            const [w, h] = icon.sizes.split('x').map(Number);
            expect(pngSize(file), icon.src).toEqual({ width: w, height: h });
        }
    });

    it('starts inside its own scope', () => {
        // The start URL sits inside the scope: outside it the installed app would open
        // in a browser tab instead.
        expect(manifest.start_url.startsWith(manifest.scope)).toBe(true);
    });
});

describe('index.html links the install and tab icons', () => {
    const page = readFileSync(INDEX_HTML, 'utf8');

    it('links the manifest', () => {
        expect(page).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
    });

    it('has exactly one theme-color meta, with the light default', () => {
        const metas = [...page.matchAll(/<meta\s+name="theme-color"[^>]*>/g)];
        expect(metas).toHaveLength(1);
        expect(metas[0]![0]).toContain('content="#ffffff"');
    });

    it('puts the theme-color meta before the script that rewrites it', () => {
        expect(page.indexOf('name="theme-color"')).toBeLessThan(page.indexOf('/theme-init.js'));
    });

    it('links tab icons and the iPhone icon that exist in public/', () => {
        const hrefs = [...page.matchAll(/<link\s+rel="(?:icon|apple-touch-icon)"\s+href="([^"]+)"/g)].map((m) => m[1]!);
        expect(hrefs).toEqual([
            '/icons/favicon.svg',
            '/icons/favicon-32.png',
            '/icons/favicon-16.png',
            '/icons/apple-touch-icon.png',
        ]);
        for (const href of hrefs) expect(existsSync(join(PUBLIC, href)), href).toBe(true);
    });

    it('has an opaque 180 px iPhone icon', () => {
        expect(pngSize(join(PUBLIC, 'icons', 'apple-touch-icon.png'))).toEqual({ width: 180, height: 180 });
        // Colour type 2 is RGB with no alpha channel: iOS fills transparency with black.
        expect(readFileSync(join(PUBLIC, 'icons', 'apple-touch-icon.png'))[25]).toBe(2);
    });
});
