// Builds the static website into site/dist/: node site/build.mjs (no dependencies, Node 18+).
//   /index.html (EN), /ru/index.html (RU), 404.html, sitemap.xml, llms.txt, and site/static/* copied as is.
// Settings live in site/site.config.json: siteUrl (absolute, with the trailing slash), repoUrl (the public source code),
// downloadUrl (empty = "Coming soon"), googleVerification (Search Console HTML-tag token, optional). SITE_URL in the environment overrides siteUrl.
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

// The author's public contacts: footer, JSON-LD and llms.txt (published on the author's request).
const AUTHOR = {
  name: { en: 'Aleksandr Razin', ru: 'Александр Разин' }, // privacy-check: allow
  email: 'razin.x.aleks@gmail.com', // privacy-check: allow
  linkedin: 'https://www.linkedin.com/in/a-razin', // privacy-check: allow
  site: 'https://razinaleksandr.github.io/', // privacy-check: allow
};

// Coding agents Real is verified with (hero row, FAQ, JSON-LD). Add one only after it passes the same checks.
const AGENTS = ['Claude Code', 'Codex'];
// Real is open source (LICENSE, MIT): the repository is linked from the nav, the hero, the end and the footer.
const REPO = cfg.repoUrl;
const LICENSE_URL = `${REPO}/blob/main/LICENSE`;
// Downloads of Real.dmg, summed over all GitHub releases: real numbers only, never made up. The build puts the current
// number in the page (no layout shift, works without JS); site.js keeps it live. Hidden below downloadsMin.
const DL_API = `https://api.github.com/repos/${new URL(REPO).pathname.replace(/^\/|\/$/g, '')}/releases?per_page=100`;
const DL_MIN = Number(cfg.downloadsMin ?? 100);
const DL_ICON = '<svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.2v8.3M4.4 7 8 10.6 11.6 7M2.8 13.6h10.4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
async function fetchDownloads() {
  try {
    const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'real-site-build' };
    if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    const r = await fetch(DL_API, { headers, signal: AbortSignal.timeout(5000) });
    if (!r.ok) return null;
    return (await r.json()).reduce((s, rel) => s + rel.assets.filter((a) => /\.dmg$/i.test(a.name)).reduce((t, a) => t + a.download_count, 0), 0);
  } catch {
    return null; // offline build: the page starts hidden and site.js fills it in
  }
}
const downloads = await fetchDownloads();

// Google Analytics 4: site.config.json gaMeasurementId (empty = none). Strict consent: gtag.js is not even loaded until
// the visitor clicks Allow in the banner (site.js); the choice stays in localStorage and the footer reopens it. Google
// signals and ad personalisation stay off.
const GA = String(cfg.gaMeasurementId || '').trim();
if (GA && !/^G-[A-Z0-9]{4,}$/.test(GA)) throw new Error('site.config.json: gaMeasurementId must look like G-XXXXXXXXXX');
const gaHead = GA
  // The order matters: config sends the page_view, so it goes after the consent is granted (an earlier config sent it
  // as a consent-denied ping, gcs=G100, which the reports barely count).
  ? `<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}` +
    `var realOk=false;try{realOk=localStorage.getItem('real-analytics')==='yes'}catch(e){}` +
    `gtag('consent','default',{ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied',analytics_storage:realOk?'granted':'denied'});` +
    `window.realGA=function(){if(realGA.on)return;realGA.on=1;gtag('consent','update',{analytics_storage:'granted'});` +
    `gtag('js',new Date());gtag('config','${GA}',{allow_google_signals:false,allow_ad_personalization_signals:false});` +
    `var s=document.createElement('script');s.async=true;s.src='https://www.googletagmanager.com/gtag/js?id=${GA}';document.head.appendChild(s)};` +
    `if(realOk)addEventListener('load',realGA)</script>\n`
  : '';
const GH = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z"/></svg>';
const CHECK = '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="6.25" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M4.2 7.2l1.9 1.9 3.7-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

// Space → Project → Chat: the columns of the "How it's organized" section, from the fixture world of the screenshots.
// One state per Space; the CSS selects the Space, then its first project, then that project's first chat (15 s loop).
// The names are the app's own, so they stay in English on both pages.
const WORLD = [
  { title: 'Acme', badge: 'AC', color: '#35c4a8', root: '~/work/acme', account: 'you@acme.example', waiting: 1,
    projects: [['website', 2], ['api', 2]],
    chats: [['dark-mode', 'amber', 'needs', '2m', 'Add a dark mode toggle to the header'],
      ['fix-login-bug', 'green', 'open', '35m', 'Users get logged out after a page refresh']] },
  { title: 'Side project', badge: 'SP', color: '#a990ff', root: '~/side-project', account: 'you@home.example', working: true,
    projects: [['mobile-app', 2], ['landing', 1]],
    chats: [['onboarding-flow', 'blue', 'working', '1m', 'Build the three onboarding screens'],
      ['push-notifications', 'ring', 'idle', '2d', 'Send a push notification when someone replies']] },
  { title: 'Personal', badge: 'PE', color: '#f2789f', root: '~/personal', account: 'you@home.example',
    projects: [['blog', 1], ['General', 1]],
    chats: [['next-post', 'ring', 'idle', '20h', 'Outline my next post about learning to cook']] },
];
const FOLDER = '<svg class="m-ico" viewBox="0 0 18 18" aria-hidden="true"><path d="M2 5a1.5 1.5 0 0 1 1.5-1.5h3.4l1.6 1.8h6A1.5 1.5 0 0 1 16 6.8v6.7A1.5 1.5 0 0 1 14.5 15h-11A1.5 1.5 0 0 1 2 13.5z"/></svg>';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Values with markup (the H1) go in as they are; plain text is escaped, so it is safe in attributes too.
const val = (s) => (/<[a-z]/i.test(String(s)) ? String(s) : esc(s));

function modelVis(t) {
  const word = { needs: t.legendNeeds, working: t.legendWorking, open: t.legendOpen, idle: t.legendIdle };
  const pulse = { amber: ' pulse-fast', blue: ' pulse' };
  const st = (i) => `m-s${i + 1}`;
  const sel = (j, i) => (j ? '' : ` m-sel ${st(i)}`);
  const spaces = WORLD.map((w, i) =>
    `<li class="m-row m-sp ${st(i)}" style="--c:${w.color}"><span class="m-badge">${w.badge}</span>` +
    `<span class="m-name"><b>${esc(w.title)}</b><small>${esc(w.account)}</small></span>` +
    (w.waiting ? `<span class="m-count">${w.waiting}</span>` : w.working ? '<span class="dot dot-blue pulse"></span>' : '') +
    '<i class="m-chev">›</i></li>').join('');
  const projects = WORLD.map((w, i) =>
    `<div class="m-set m-ps ${st(i)}" style="--c:${w.color}"><p class="m-head"><b>${esc(w.title)}</b><span>${esc(w.root)}</span></p><ul>` +
    w.projects.map(([p, n], j) =>
      `<li class="m-row m-pr${sel(j, i)}">${FOLDER}<span class="m-name"><b>${esc(p)}</b><small>${esc(p === 'General' ? w.root : `${w.root}/${p}`)}</small></span>` +
      `<span class="m-n">${n}</span><i class="m-chev">›</i></li>`).join('') + '</ul></div>').join('');
  const chats = WORLD.map((w, i) =>
    `<div class="m-set m-cs ${st(i)}"><p class="m-head"><b>${esc(w.projects[0][0])}</b><span>${esc(t.mChats)}</span></p><ul>` +
    w.chats.map(([c, dot, s, ago, prompt], j) =>
      `<li class="m-row m-ch${sel(j, i)}"><span class="dot dot-${dot}${pulse[dot] || ''}"></span>` +
      `<span class="m-name"><b>${esc(c)}</b><small>${esc(prompt)}</small></span>` +
      `<span class="m-st st-${s}">${esc(word[s])}<small>${ago}</small></span></li>`).join('') + '</ul></div>').join('');
  const cap = (n) => `<div class="m-cap m-c${n}"><span class="m-num">${n}</span><b>${esc(t[`m${n}T`])}</b><span>${esc(t[`m${n}D`])}</span></div>`;
  return `<div class="model-grid reveal">` +
    `<div class="m-col">${cap(1)}<div class="m-panel m-c1"><p class="m-head"><b>${esc(t.mSpaces)}</b></p><ul>${spaces}</ul></div></div>` +
    `<div class="m-col">${cap(2)}<div class="m-panel m-c2">${projects}</div></div>` +
    `<div class="m-col">${cap(3)}<div class="m-panel m-c3">${chats}</div></div></div>`;
}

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
  const source = `<a class="btn" href="${esc(REPO)}" rel="noopener">${GH}${esc(t.source)}</a>`;
  const showDl = downloads != null && downloads >= DL_MIN;
  const dlForm = showDl ? t.dlForms[new Intl.PluralRules(lang).select(downloads)] || t.dlForms.other : '';
  const dl = `<div class="dl-wrap"><a class="dl" href="${esc(REPO)}/releases" rel="noopener" title="${esc(t.dlTitle)}" data-dl` +
    ` data-api="${esc(DL_API)}" data-min="${DL_MIN}" data-n="${showDl ? downloads : ''}" data-forms="${esc(JSON.stringify(t.dlForms))}"` +
    `${showDl ? '' : ' hidden'}>${DL_ICON}<b class="dl-n">${showDl ? new Intl.NumberFormat(t.locale.replace('_', '-')).format(downloads) : ''}</b>` +
    `<span class="dl-w">${esc(dlForm)}</span><i class="dot dot-green" aria-hidden="true"></i></a></div>`;
  const agents = `<div class="agents reveal"><span>${esc(t.agentsLabel)}</span><ul>` +
    AGENTS.map((a) => `<li>${CHECK}${esc(a)}</li>`).join('') + '</ul></div>';
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'Real',
    description: t.description,
    url,
    inLanguage: lang,
    operatingSystem: 'macOS 13.3 or later (Apple silicon)',
    applicationCategory: 'DeveloperApplication',
    author: { '@type': 'Person', name: AUTHOR.name.en, url: AUTHOR.site, sameAs: [AUTHOR.linkedin] },
    softwareRequirements: `A coding agent, installed and signed in. Verified: ${AGENTS.join(', ')}`,
    license: 'https://opensource.org/licenses/MIT',
    isAccessibleForFree: true,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    sameAs: [REPO],
    ...(showDl ? { interactionStatistic: { '@type': 'InteractionCounter', interactionType: 'https://schema.org/DownloadAction', userInteractionCount: downloads } } : {}),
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
    otherLocale: T[other].locale,
    // EN | RU with the current page's language lit
    langSwitch: `<div class="lang-switch" role="group" aria-label="${esc(t.langLabel)}">` +
      ['en', 'ru'].map((l) => (l === lang
        ? `<span class="on" aria-current="page" lang="${l}">${l.toUpperCase()}</span>`
        : `<a href="${lang === 'en' ? 'ru/' : '../'}" hreflang="${l}" lang="${l}" title="${esc(t.navOtherLabel)}">${l.toUpperCase()}</a>`)).join('') +
      '</div>',
    modelVis: modelVis(t),
    authorName: AUTHOR.name[lang],
    authorEmail: AUTHOR.email,
    authorLinkedin: AUTHOR.linkedin,
    authorSite: AUTHOR.site,
    authorSiteLabel: AUTHOR.site.replace(/^https:\/\/|\/$/g, ''),
    agents,
    sourceBtn: source,
    dl,
    gh: GH,
    aOss: t.aOss.replace('{repo}', esc(REPO)),
    repo: REPO,
    licenseUrl: LICENSE_URL,
    cta,
    heroDots,
    // a point on the 390×844 phone screen → the tap's place in the frame (the screen starts under the 12.5cqw status bar)
    tapStyle: tapAt(phone.tap),
    termStyle: tapAt(phone.term),
    ld: JSON.stringify(ld).replace(/</g, '\\u003c'),
    ga: gaHead,
    consent: GA
      ? `<div class="consent" id="consent" role="dialog" aria-label="${esc(t.consentLabel)}" hidden><p>${esc(t.consentText)}</p>` +
        `<div class="consent-btns"><button class="btn btn-sm" type="button" data-consent="no">${esc(t.consentNo)}</button>` +
        `<button class="btn btn-sm btn-primary" type="button" data-consent="yes">${esc(t.consentYes)}</button></div></div>`
      : '',
    consentLink: GA ? ` · <button class="foot-btn" type="button" data-consent-open>${esc(t.consentSettings)}</button>` : '',
    verify: cfg.googleVerification ? `<meta name="google-site-verification" content="${esc(cfg.googleVerification)}">\n` : '',
    v,
  };
  const RAW = new Set(['ga', 'consent', 'consentLink', 'dl', 'sourceBtn', 'gh', 'cta', 'heroDots', 'ld', 'verify', 'tapStyle', 'termStyle', 'langSwitch', 'modelVis', 'agents']);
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
const e = T.en;
const strip = (s) => String(s).replace(/<[^>]+>/g, '');
const llms = `# Real

> ${e.a1}

${e.a2} ${e.a3} ${e.a4}

- Requirements: ${e.a5}
- ${e.q8} ${e.a8}
- ${e.qInstall} ${e.aInstall}
- ${e.q7} ${e.a7}
- ${e.qOss} ${strip(e.aOss)}
- Source code (MIT): ${REPO}
- ${e.a6}
- Made by ${AUTHOR.name.en}: ${AUTHOR.site} · ${AUTHOR.linkedin}

## How it's organized

- ${e.modelTitle} ${e.modelText}
- ${e.m1T}: ${e.m1D}
- ${e.m2T}: ${e.m2D}
- ${e.m3T}: ${e.m3D}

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

- [Real (English)](${siteUrl}): ${e.description}
- [Real (Русский)](${siteUrl}ru/): ${T.ru.description}
`;

await rm(dist, { recursive: true, force: true });
await cp(path.join(here, 'static'), dist, { recursive: true, filter: (src) => !/(hero|phone)\.json$/.test(src) && !src.endsWith('.DS_Store') });
await mkdir(path.join(dist, 'ru'), { recursive: true });
await writeFile(path.join(dist, 'index.html'), render('en'));
await writeFile(path.join(dist, 'ru', 'index.html'), render('ru'));
await writeFile(path.join(dist, '404.html'), notFound());
await writeFile(path.join(dist, 'sitemap.xml'), sitemap);
await writeFile(path.join(dist, 'llms.txt'), llms);
// the video guide (one copy in the repo, under web/public/demo, where the app's player uses it too)
const demo = path.join(here, '..', 'web', 'public', 'demo');
for (const lang of ['en', 'ru']) await copyFile(path.join(demo, `real-guide-${lang}.mp4`), path.join(dist, 'media', `guide-${lang}.mp4`));
console.log(`[site] built ${path.relative(process.cwd(), dist) || dist} for ${siteUrl} (assets v=${v})`);
