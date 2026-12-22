/**
 * Standalone decision-record export.
 *
 * The exported file is built ONLY from the record's rendered markup, so it carries exactly
 * what the viewer was shown: the same redaction, no hypothetical (what-if) results, and no
 * cached Jira metadata. Everything it needs is embedded; it makes no network request.
 *
 * Pure string functions, so they can be tested without a browser.
 */

/** System font stacks for the exported file (the app's web fonts are not embedded). */
const FONT_FALLBACKS = `:root{--serif:Georgia,'Times New Roman',Times,serif;--sans:system-ui,-apple-system,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;--mono:ui-monospace,'SF Mono',Menlo,Consolas,'Liberation Mono',monospace}`;

const STANDALONE_CSS = `
html{background:#fff}
body{margin:0;padding:32px 24px;background:#fff}
.record{border:0;box-shadow:none;margin:0 auto}
.record-img-missing{display:flex;align-items:center;justify-content:center;aspect-ratio:4/3;border:1px solid #d9d4ca;font:400 11px/1.4 var(--sans);color:#5c5852;padding:8px;text-align:center}
@media print{body{padding:0}}
`;

/** Removes @font-face rules, @import rules and every url() that is not an embedded data: URI. */
export function standaloneCss(css: string): string {
  let out = '';
  let i = 0;
  // Strip @font-face { ... } blocks (balanced braces).
  while (i < css.length) {
    const at = css.indexOf('@font-face', i);
    if (at < 0) { out += css.slice(i); break; }
    out += css.slice(i, at);
    const open = css.indexOf('{', at);
    if (open < 0) break;
    let depth = 1;
    let j = open + 1;
    while (j < css.length && depth > 0) {
      if (css[j] === '{') depth++;
      else if (css[j] === '}') depth--;
      j++;
    }
    i = j;
  }
  out = out.replace(/@import[^;]*;/gi, '');
  out = out.replace(/url\(\s*(['"]?)(?!data:)[^)'"]*\1\s*\)/gi, 'none');
  // Never let the stylesheet close the <style> element.
  out = out.replace(/<\/style/gi, '<\\/style');
  return `${out}\n${FONT_FALLBACKS}\n${STANDALONE_CSS}`;
}

const escapeAttr = (t: string) => t.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);
const unescapeAttr = (t: string) => t.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&');
const attr = (tag: string, name: string): string | null => {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i'));
  return m ? unescapeAttr(m[2] ?? m[3] ?? '') : null;
};

/**
 * Replaces each <img> with the same image as an embedded data: URI (keeping its alt text),
 * or, when no embedded copy is available, with a text placeholder that keeps the alt text.
 */
export function inlineImages(markup: string, images: ReadonlyMap<string, string>): { markup: string; embedded: number; missing: number } {
  let embedded = 0;
  let missing = 0;
  const out = markup.replace(/<img\b[^>]*>/gi, (tag) => {
    const src = attr(tag, 'src') ?? '';
    const alt = attr(tag, 'alt') ?? '';
    const data = images.get(src);
    if (data && data.startsWith('data:image/')) {
      embedded++;
      const cls = attr(tag, 'class');
      const w = attr(tag, 'width');
      const h = attr(tag, 'height');
      return `<img${cls ? ` class="${escapeAttr(cls)}"` : ''} src="${escapeAttr(data)}" alt="${escapeAttr(alt)}"${w ? ` width="${escapeAttr(w)}"` : ''}${h ? ` height="${escapeAttr(h)}"` : ''}>`;
    }
    missing++;
    return `<span class="record-img-missing" role="img" aria-label="${escapeAttr(alt)}">${escapeAttr(alt ? `Image not embedded: ${alt}` : 'Image not embedded')}</span>`;
  });
  return { markup: out, embedded, missing };
}

/** Removes controls and scripts: the export is a document, not an app. */
export function stripInteractive(markup: string): string {
  return markup
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<button\b[\s\S]*?<\/button>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi, '');
}

/**
 * Every reference in the document that would need the network or another file:
 * src/href/srcset/xlink:href/poster attributes, url() and @import, except embedded
 * data: URIs and in-document #fragments.
 */
export function externalReferences(html: string): string[] {
  const refs: string[] = [];
  const keep = (v: string) => {
    const t = v.trim();
    if (t === '' || t.startsWith('data:') || t.startsWith('#')) return;
    refs.push(t);
  };
  for (const m of html.matchAll(/\s(?:src|href|xlink:href|poster|action|formaction)\s*=\s*("([^"]*)"|'([^']*)')/gi)) keep(m[2] ?? m[3] ?? '');
  for (const m of html.matchAll(/\ssrcset\s*=\s*("([^"]*)"|'([^']*)')/gi)) for (const part of (m[2] ?? m[3] ?? '').split(/,\s+/)) keep(part.trim().split(/\s+/)[0] ?? '');
  for (const m of html.matchAll(/url\(\s*(['"]?)([^)'"]*)\1\s*\)/gi)) keep(m[2] ?? '');
  for (const m of html.matchAll(/@import\s+(?:url\()?\s*['"]?([^'");\s]+)/gi)) keep(m[1] ?? '');
  return refs;
}

export interface StandaloneRecord {
  readonly html: string;
  readonly embeddedImages: number;
  readonly missingImages: number;
}

/** Builds the complete, self-contained HTML document for a rendered record. */
export function buildStandaloneRecord(input: { title: string; markup: string; css: string; images: ReadonlyMap<string, string> }): StandaloneRecord {
  const imgs = inlineImages(stripInteractive(input.markup), input.images);
  // Any remaining link (for example an <a href>) is kept as text only.
  const body = imgs.markup.replace(/\s(href|xlink:href|srcset|poster)\s*=\s*("(?!data:|#)[^"]*"|'(?!data:|#)[^']*')/gi, '');
  const html =
    '<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    `<meta name="generator" content="AFTERLIGHT decision record export"><title>${escapeAttr(input.title)}</title>` +
    `<style>${standaloneCss(input.css)}</style></head><body><main>${body}</main></body></html>`;
  return { html, embeddedImages: imgs.embedded, missingImages: imgs.missing };
}
