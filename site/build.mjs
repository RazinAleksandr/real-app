// Builds the static website into site/dist/: node site/build.mjs (no dependencies, Node 18+).
//   /index.html (EN), /ru/index.html (RU), 404.html, sitemap.xml, llms.txt, and site/static/* copied as is.
// Settings live in site/site.config.json: siteUrl (absolute, with the trailing slash), downloadUrl (empty = "Coming
// soon"), googleVerification (Search Console HTML-tag token, optional). SITE_URL in the environment overrides siteUrl.
import { readFile, writeFile, mkdir, cp, rm, copyFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import T from './src/i18n.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, 'dist');
const cfg = JSON.parse(await readFile(path.join(here, 'site.config.json'), 'utf8'));
const siteUrl = (process.env.SITE_URL || cfg.siteUrl).replace(/\/?$/, '/');
const basePath = new URL(siteUrl).pathname; // e.g. /real-app/
const template = await readFile(path.join(here, 'src', 'page.html'), 'utf8');
const hero = JSON.parse(await readFile(path.join(here, 'static', 'media', 'hero.json'), 'utf8'));
const phone = JSON.parse(await readFile(path.join(here, 'static', 'media', 'phone.json'), 'utf8'));
const tapAt = (p) => `left:${(p.x * 100).toFixed(2)}%;top:calc(12.5cqw + ${(p.y * 216.41).toFixed(2)}cqw)`;
const css = await readFile(path.join(here, 'static', 'css', 'site.css'));
const js = await readFile(path.join(here, 'static', 'js', 'site.js'));
const v = createHash('sha1').update(css).update(js).digest('hex').slice(0, 8);
const today = new Date().toISOString().slice(0, 10);

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Values with markup (the H1) go in as they are; plain text is escaped, so it is safe in attributes too.
const val = (s) => (/<[a-z]/i.test(String(s)) ? String(s) : esc(s));

function render(lang) {
  const t = T[lang];
  const other = lang === 'en' ? 'ru' : 'en';
  const url = siteUrl + t.path;
  const base = lang === 'en' ? '' : '../';
  const cta = cfg.downloadUrl
    ? `<a class="btn" href="${esc(cfg.downloadUrl)}">${esc(t.download)}</a>`
    : `<span class="btn btn-soon" aria-disabled="true">${esc(t.soon)}</span>`;
  const heroDots = Object.entries(hero.dots || {})
    .map(([k, p]) => `<span class="halo halo-${k}" style="left:${p.x}%;top:${p.y}%" aria-hidden="true"></span>`)
    .join('');
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'Real',
    description: t.description,
    url,
    inLanguage: lang,
    operatingSystem: 'macOS 13.3 or later (Apple silicon)',
    applicationCategory: 'DeveloperApplication',
    image: `${siteUrl}og.png`,
    screenshot: `${siteUrl}media/hero-2880.webp`,
    ...(cfg.downloadUrl ? { downloadUrl: cfg.downloadUrl } : {}),
  };
  const vars = {
    ...t,
    base,
    url,
    siteUrl,
    enUrl: siteUrl,
    ruUrl: `${siteUrl}ru/`,
    otherHref: lang === 'en' ? 'ru/' : '../',
    otherLang: other,
    otherLocale: T[other].locale,
    cta,
    heroDots,
    // a point on the 390×844 phone screen → the tap's place in the frame (the screen starts under the 12.5cqw status bar)
    tapStyle: tapAt(phone.tap),
    termStyle: tapAt(phone.term),
    ld: JSON.stringify(ld).replace(/</g, '\\u003c'),
    verify: cfg.googleVerification ? `<meta name="google-site-verification" content="${esc(cfg.googleVerification)}">\n` : '',
    v,
  };
  const RAW = new Set(['cta', 'heroDots', 'ld', 'verify', 'tapStyle', 'termStyle']);
  const html = template.replace(/\{\{(\w+)\}\}/g, (m, k) => {
    if (!(k in vars)) throw new Error(`site/src/page.html: unknown placeholder ${m} (${lang})`);
    return RAW.has(k) ? vars[k] : val(vars[k]);
  });
  return html;
}

function notFound() {
  const t = T.en;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(t.notFoundTitle)} · Real</title><meta name="robots" content="noindex">
<link rel="icon" href="${basePath}favicon.ico" sizes="32x32"><link rel="icon" href="${basePath}icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="${basePath}css/site.css?v=${v}"></head>
<body><main class="end" style="min-height:100vh;display:grid;place-items:center"><div class="hero-bg" aria-hidden="true"><i class="orb o3"></i></div>
<div class="end-in"><img src="${basePath}icon.svg" width="72" height="72" alt="Real">
<h2>${esc(t.notFoundTitle)}</h2><p style="color:var(--muted);margin-top:12px">${esc(t.notFoundText)} · ${esc(T.ru.notFoundText)}</p>
<div class="ctas"><a class="btn btn-primary" href="${basePath}">${esc(t.notFoundBack)}</a><a class="btn" href="${basePath}ru/">${esc(T.ru.notFoundBack)}</a></div></div></main></body></html>
`;
}

const alternates = `
    <xhtml:link rel="alternate" hreflang="en" href="${siteUrl}"/>
    <xhtml:link rel="alternate" hreflang="ru" href="${siteUrl}ru/"/>
    <xhtml:link rel="alternate" hreflang="x-default" href="${siteUrl}"/>`;
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
  <url><loc>${siteUrl}</loc><lastmod>${today}</lastmod>${alternates}
  </url>
  <url><loc>${siteUrl}ru/</loc><lastmod>${today}</lastmod>${alternates}
  </url>
</urlset>
`;
const strip = (s) => String(s).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const e = T.en;
const llms = `# Real

> ${e.a1}

${e.a2} ${e.a3} ${e.a4}

- Requirements: ${e.a5}
- ${e.q7} ${e.a7}
- ${e.a6}

## Features

- ${e.f1Title} ${e.f1Text}
- ${e.f2Title} ${e.f2Text}
- ${e.f3Title} ${e.f3Text}
- ${e.f4Title} ${e.f4Text}
- ${e.b1Title}: ${e.b1Text}
- ${e.phoneTitle} ${e.phoneText}
- ${e.b3Title}: ${e.b3Text}
- ${e.b5Title}: ${e.b5Text}

## How Real differs

- ${e.cmp1Us} (${e.cmp1Them.replace(/\.$/, '')} — not in Real.)
- ${e.cmp2Us}
- ${e.cmp3Us}

## Pages

- [Real (English)](${siteUrl}): ${strip(e.lede)}
- [Real (Русский)](${siteUrl}ru/): ${strip(T.ru.lede)}
`;

await rm(dist, { recursive: true, force: true });
await cp(path.join(here, 'static'), dist, { recursive: true, filter: (src) => !/(hero|phone)\.json$/.test(src) && !src.endsWith('.DS_Store') });
await mkdir(path.join(dist, 'ru'), { recursive: true });
await writeFile(path.join(dist, 'index.html'), render('en'));
await writeFile(path.join(dist, 'ru', 'index.html'), render('ru'));
await writeFile(path.join(dist, '404.html'), notFound());
await writeFile(path.join(dist, 'sitemap.xml'), sitemap);
await writeFile(path.join(dist, 'llms.txt'), llms);
// the 30-second guide (one copy in the repo, under web/public/demo, where the app's player uses it too)
const demo = path.join(here, '..', 'web', 'public', 'demo');
for (const lang of ['en', 'ru']) await copyFile(path.join(demo, `real-guide-30s-${lang}.mp4`), path.join(dist, 'media', `guide-${lang}.mp4`));
console.log(`[site] built ${path.relative(process.cwd(), dist) || dist} for ${siteUrl} (assets v=${v})`);
