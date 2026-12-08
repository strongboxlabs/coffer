/**
 * Hand a file to the browser to save: a backup the server sent, a report's CSV the
 * server built, or one the browser built from the server's figures.
 *
 * The file is fetched through the app's own request path first (cookie included,
 * a refusal an ApiError like any other), never by pointing the browser at the URL:
 * a plain link would carry no error the page can show, and a refusal would save
 * the server's error body under the file's name.
 *
 * An object URL for the blob, an anchor with `download` clicked, and the URL let go.
 */
export function triggerDownload(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
}

/** Characters no file name may hold on the systems people save to, and the controls. */
// eslint-disable-next-line no-control-regex
const UNSAFE = /[\\/:*?"<>|\u0000-\u001f\u007f]/g;

/** Names Windows keeps for devices, which no file may be called whatever its extension. */
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** Past this a name is cut: long enough for any report's name and range. */
const MAX_STEM = 120;

/**
 * A file name built from words the reader chose (a report's name, a range, a
 * category), made safe to save anywhere: what a file system refuses becomes a
 * space, runs of spaces close up, and the ends lose spaces and dots (Windows
 * drops a trailing dot, which would change the name it saves). A stem left
 * empty, or one a device owns, becomes `fallback`. `extension` is added after.
 */
export function safeFileName(stem: string, extension: string, fallback = 'report'): string {
    let clean = stem.replace(UNSAFE, ' ').replace(/\s+/g, ' ').trim();
    if (clean.length > MAX_STEM) clean = clean.slice(0, MAX_STEM);
    clean = clean.replace(/^[\s.]+|[\s.]+$/g, '');
    if (clean === '' || RESERVED.test(clean)) clean = fallback;
    return `${clean}.${extension}`;
}
