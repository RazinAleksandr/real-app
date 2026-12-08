#!/usr/bin/env node
// The App Store Connect page of Real for iPhone, filled from this folder through the App Store Connect API, so a
// version's page is one command instead of an afternoon of copy and paste. The texts come from metadata/<locale>/,
// the review notes from review_notes.txt, the answers from README.md (written into this file where the API needs
// them), the screenshots from screenshots.mjs's output. The API key is the one ios/release.sh uses
// (~/.config/real/asc: AuthKey_<id>.p8 and key.env), never the repository.
//
//   node ios/AppStore/asc.mjs status                     the app, its version in progress, builds, TestFlight
//   node ios/AppStore/asc.mjs listing                    texts, URLs, categories, age rating, review notes, price
//   node ios/AppStore/asc.mjs screenshots [--dir <dir>]  the screenshots (default ~/.config/real/appstore/screenshots)
//   node ios/AppStore/asc.mjs preview [--file <mp4>]     the app preview video (default ~/.config/real/appstore/preview.mp4)
//   node ios/AppStore/asc.mjs build                      the newest processed build of this version, for review
//
// The bundle id is PRODUCT_BUNDLE_IDENTIFIER in ios/Local.xcconfig or ~/.config/real/ios/Local.xcconfig. What the API
// cannot do is left to App Store Connect's website (.claude/skills/ios-release/SKILL.md): App Privacy, the review
// contact, and the final "Add for Review".
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ios = path.resolve(here, '..');
const repo = path.resolve(ios, '..');
const ASC = process.env.REAL_ASC_DIR || path.join(os.homedir(), '.config', 'real', 'asc');
const SITE = 'https://razinaleksandr.github.io/real-app/';
// metadata folder → App Store Connect locale
const LOCALES = { 'en-US': 'en-US', ru: 'ru' };
const PRIMARY = 'en-US';
const COPYRIGHT = `${new Date().getUTCFullYear()} Aleksandr Razin`; // the author, as in LICENSE
const SCREEN_TYPE = 'APP_IPHONE_67';
const PREVIEW_TYPE = 'IPHONE_67'; // the 6.9" set (1320 × 2868); App Store Connect scales it for smaller iPhones

const die = (m) => { console.error(`asc: ${m}`); process.exit(1); };
const log = (m) => console.log(`  ${m}`);
const read = (f) => fs.readFileSync(f, 'utf8').trim();

// ---------------------------------------------------------------- the API
function token() {
  const env = Object.fromEntries(read(path.join(ASC, 'key.env')).split('\n').filter((l) => l.includes('=')).map((l) => l.split('=').map((s) => s.trim())));
  if (!env.ASC_KEY_ID || !env.ASC_ISSUER_ID) die(`${ASC}/key.env needs ASC_KEY_ID and ASC_ISSUER_ID`);
  const key = fs.readFileSync(path.join(ASC, `AuthKey_${env.ASC_KEY_ID}.p8`), 'utf8');
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64({ alg: 'ES256', kid: env.ASC_KEY_ID, typ: 'JWT' })}.${b64({ iss: env.ASC_ISSUER_ID, iat: now, exp: now + 1100, aud: 'appstoreconnect-v1' })}`;
  return `${unsigned}.${crypto.sign('sha256', Buffer.from(unsigned), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}
const TOKEN = token();
async function api(method, p, body) {
  const r = await fetch(`https://api.appstoreconnect.apple.com${p}`, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  const json = text ? JSON.parse(text) : {};
  if (!r.ok) {
    const err = new Error(`${method} ${p} → ${r.status}: ${(json.errors || []).map((e) => e.detail || e.title).join('; ')}`);
    err.status = r.status;
    throw err;
  }
  return json;
}
const get = (p) => api('GET', p);
const one = (type, id, attributes, relationships) => ({ data: { type, ...(id ? { id } : {}), ...(attributes ? { attributes } : {}), ...(relationships ? { relationships } : {}) } });
const rel = (type, id) => ({ data: { type, id } });

// ---------------------------------------------------------------- what we work on
function bundleId() {
  for (const f of [path.join(ios, 'Local.xcconfig'), path.join(os.homedir(), '.config', 'real', 'ios', 'Local.xcconfig')]) {
    const m = fs.existsSync(f) && read(f).match(/^PRODUCT_BUNDLE_IDENTIFIER\s*=\s*(\S+)/m);
    if (m) return m[1];
  }
  die('no PRODUCT_BUNDLE_IDENTIFIER in ios/Local.xcconfig or ~/.config/real/ios/Local.xcconfig');
}
const marketingVersion = () => read(path.join(ios, 'Real.xcconfig')).match(/^MARKETING_VERSION\s*=\s*(\S+)/m)[1];
const app = (await get(`/v1/apps?filter[bundleId]=${bundleId()}`)).data[0] || die(`no app with bundle id ${bundleId()} in App Store Connect`);
const editable = ['PREPARE_FOR_SUBMISSION', 'DEVELOPER_REJECTED', 'REJECTED', 'METADATA_REJECTED', 'INVALID_BINARY'];
const version = (await get(`/v1/apps/${app.id}/appStoreVersions?filter[platform]=IOS&limit=10`)).data.find((v) => editable.includes(v.attributes.appStoreState));
const appInfo = (await get(`/v1/apps/${app.id}/appInfos`)).data.find((i) => (i.attributes.appStoreState || i.attributes.state) !== 'READY_FOR_DISTRIBUTION');
const text = (dir, f) => { const p = path.join(here, 'metadata', dir, f); return fs.existsSync(p) ? read(p) : ''; };

const cmd = process.argv[2];
if (cmd === 'status') await status();
else if (cmd === 'listing') await listing();
else if (cmd === 'screenshots') await screenshots();
else if (cmd === 'build') await attachBuild();
else if (cmd === 'preview') await preview();
else die('usage: asc.mjs status | listing | screenshots [--dir <dir>] | preview [--file <mp4>] | build');

async function status() {
  console.log(`${app.attributes.name} (${app.attributes.bundleId}), primary language ${app.attributes.primaryLocale}`);
  console.log(version ? `version ${version.attributes.versionString}: ${version.attributes.appStoreState}` : 'no version in progress');
  const builds = (await get(`/v1/builds?filter[app]=${app.id}&sort=-uploadedDate&limit=5`)).data;
  for (const b of builds) console.log(`build ${b.attributes.version}: ${b.attributes.processingState}, uploaded ${b.attributes.uploadedDate}`);
  const groups = (await get(`/v1/apps/${app.id}/betaGroups`)).data;
  for (const g of groups) console.log(`TestFlight group "${g.attributes.name}"${g.attributes.isInternalGroup ? ' (internal)' : ''}`);
}

// ---------------------------------------------------------------- texts and answers
async function listing() {
  if (!version || !appInfo) die('no version in progress: create the next version in App Store Connect first');
  console.log(`${app.attributes.name}: version ${version.attributes.versionString} → ${marketingVersion()}`);

  // the version: its number (the build's CFBundleShortVersionString), copyright
  await api('PATCH', `/v1/appStoreVersions/${version.id}`, one('appStoreVersions', version.id, { versionString: marketingVersion(), copyright: COPYRIGHT }));
  log(`version ${marketingVersion()}, © ${COPYRIGHT}`);

  // name, subtitle and privacy policy per language; English (U.S.) is the primary one
  const infoLocs = (await get(`/v1/appInfos/${appInfo.id}/appInfoLocalizations`)).data;
  for (const [dir, locale] of Object.entries(LOCALES)) {
    const attrs = { name: text(dir, 'name.txt'), subtitle: text(dir, 'subtitle.txt'), privacyPolicyUrl: `${SITE}${locale === 'ru' ? 'ru/' : ''}privacy/` };
    const have = infoLocs.find((l) => l.attributes.locale === locale);
    if (have) await api('PATCH', `/v1/appInfoLocalizations/${have.id}`, one('appInfoLocalizations', have.id, attrs));
    else await api('POST', '/v1/appInfoLocalizations', one('appInfoLocalizations', null, { locale, ...attrs }, { appInfo: rel('appInfos', appInfo.id) }));
    log(`${locale}: name "${attrs.name}", subtitle "${attrs.subtitle}"`);
  }

  // description, keywords, promotional text, What's New and the URLs per language
  const verLocs = (await get(`/v1/appStoreVersions/${version.id}/appStoreVersionLocalizations`)).data;
  // the first version (no other one was ever made) has no What's New
  const first = (await get(`/v1/apps/${app.id}/appStoreVersions?filter[platform]=IOS&limit=2`)).data.length === 1;
  for (const [dir, locale] of Object.entries(LOCALES)) {
    const lang = locale === 'ru' ? 'ru/' : '';
    const attrs = {
      description: text(dir, 'description.txt'),
      keywords: text(dir, 'keywords.txt'),
      promotionalText: text(dir, 'promotional_text.txt'),
      supportUrl: `${SITE}${lang}support/`,
      marketingUrl: `${SITE}${lang}iphone/`,
      ...(first ? {} : { whatsNew: text(dir, 'release_notes.txt') }),
    };
    const have = verLocs.find((l) => l.attributes.locale === locale);
    if (have) await api('PATCH', `/v1/appStoreVersionLocalizations/${have.id}`, one('appStoreVersionLocalizations', have.id, attrs));
    else await api('POST', '/v1/appStoreVersionLocalizations', one('appStoreVersionLocalizations', null, { locale, ...attrs }, { appStoreVersion: rel('appStoreVersions', version.id) }));
    log(`${locale}: description, keywords, promotional text${first ? '' : ', What’s New'}, support and marketing URLs`);
  }

  // English (U.S.) primary; a language nobody wrote (the one App Store Connect started with) goes
  if (app.attributes.primaryLocale !== PRIMARY) {
    await api('PATCH', `/v1/apps/${app.id}`, one('apps', app.id, { primaryLocale: PRIMARY }));
    log(`primary language ${app.attributes.primaryLocale} → ${PRIMARY}`);
  }
  const ours = Object.values(LOCALES);
  for (const l of (await get(`/v1/appStoreVersions/${version.id}/appStoreVersionLocalizations`)).data.filter((x) => !ours.includes(x.attributes.locale))) {
    await api('DELETE', `/v1/appStoreVersionLocalizations/${l.id}`);
    log(`removed the empty ${l.attributes.locale} version page`);
  }
  for (const l of (await get(`/v1/appInfos/${appInfo.id}/appInfoLocalizations`)).data.filter((x) => !ours.includes(x.attributes.locale))) {
    await api('DELETE', `/v1/appInfoLocalizations/${l.id}`);
    log(`removed the empty ${l.attributes.locale} app information`);
  }

  // categories; content rights: no third-party content
  await api('PATCH', `/v1/appInfos/${appInfo.id}`, one('appInfos', appInfo.id, null, {
    primaryCategory: rel('appCategories', 'DEVELOPER_TOOLS'),
    secondaryCategory: rel('appCategories', 'PRODUCTIVITY'),
  }));
  await api('PATCH', `/v1/apps/${app.id}`, one('apps', app.id, { contentRightsDeclaration: 'DOES_NOT_USE_THIRD_PARTY_CONTENT' }));
  log('categories Developer Tools and Productivity; no third-party content');

  // age rating: "None" / "No" to every question (README.md), so 4+. Apple wants every answer in one request and the
  // questionnaire grows over the years, so the answers start as "No" and the API's errors say which question wants a
  // level ("None") instead, or which one is missing.
  const decl = (await get(`/v1/appInfos/${appInfo.id}/ageRatingDeclaration`)).data;
  const skip = new Set(['kidsAgeBand', 'ageRatingOverride', 'ageRatingOverrideV2', 'koreaAgeRatingOverride', 'gracRatingClassificationNumber', 'developerAgeRatingInfoUrl']);
  const answers = Object.fromEntries(Object.keys(decl.attributes).filter((k) => !skip.has(k)).map((k) => [k, false]));
  for (let tries = 0; ; tries++) {
    try {
      await api('PATCH', `/v1/ageRatingDeclarations/${decl.id}`, one('ageRatingDeclarations', decl.id, answers));
      break;
    } catch (e) {
      const fixes = [...e.message.matchAll(/attribute '(\w+)'(?:\. Expected a (\w+)| with this request)/g)];
      if (!fixes.length || tries > 5) throw e;
      for (const [, k, want] of fixes) answers[k] = want === 'STRING' ? 'NONE' : false;
    }
  }
  log('age rating: none of the questionnaire’s content (4+)');

  // App Review: no sign-in, the notes, and the contact App Review calls (not shown to users). The contact lives
  // outside the repository, in ~/.config/real/asc/contact.env: CONTACT_FIRST_NAME, CONTACT_LAST_NAME, CONTACT_PHONE
  // (+<country code> …), CONTACT_EMAIL. Apple takes a change of the notes only together with the contact.
  const notes = read(path.join(here, 'review_notes.txt'));
  if (notes.includes('PAIRING_VIDEO_URL')) die('review_notes.txt still has PAIRING_VIDEO_URL');
  const cfile = path.join(ASC, 'contact.env');
  const c = fs.existsSync(cfile) ? Object.fromEntries(read(cfile).split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()])) : null;
  const contact = c ? { contactFirstName: c.CONTACT_FIRST_NAME, contactLastName: c.CONTACT_LAST_NAME, contactPhone: c.CONTACT_PHONE, contactEmail: c.CONTACT_EMAIL } : {};
  const review = await get(`/v1/appStoreVersions/${version.id}/appStoreReviewDetail`).catch((e) => (e.status === 404 ? { data: null } : Promise.reject(e)));
  const rattrs = { demoAccountRequired: false, notes, ...contact };
  if (!review.data) await api('POST', '/v1/appStoreReviewDetails', one('appStoreReviewDetails', null, rattrs, { appStoreVersion: rel('appStoreVersions', version.id) }));
  else if (c) await api('PATCH', `/v1/appStoreReviewDetails/${review.data.id}`, one('appStoreReviewDetails', review.data.id, rattrs));
  if (!review.data || c) log(`App Review: no sign-in, the notes from review_notes.txt${c ? ', the contact' : ''}`);
  if (!c) log(`App Review: no ${cfile}, so the contact${review.data ? ' and the notes' : ''} are left as they are`);

  await price();
}

// Free, in every territory but mainland China, once: a price schedule with the free price point, and availability.
// China asks for a security assessment and an AIGC (AI-generated content) filing first, and Claude Code and Codex are
// not offered there.
const NOT_IN = ['CHN'];
async function price() {
  // a new app has an empty price schedule: a price is set when it has a manual price
  const has = await get(`/v1/appPriceSchedules/${app.id}/manualPrices?limit=1`).then((r) => r.data.length > 0, (e) => (e.status === 404 ? false : Promise.reject(e)));
  if (!has) {
    const free = (await get(`/v1/apps/${app.id}/appPricePoints?filter[territory]=USA&limit=200`)).data.find((p) => Number(p.attributes.customerPrice) === 0);
    if (!free) die('no free price point for the USA');
    await api('POST', '/v1/appPriceSchedules', {
      data: {
        type: 'appPriceSchedules',
        relationships: {
          app: rel('apps', app.id),
          baseTerritory: rel('territories', 'USA'),
          manualPrices: { data: [{ type: 'appPrices', id: '${free}' }] },
        },
      },
      included: [{ type: 'appPrices', id: '${free}', attributes: { startDate: null }, relationships: { appPricePoint: rel('appPricePoints', free.id) } }],
    });
    log('price: free');
  } else log('price: already set');
  const avail = await get(`/v1/apps/${app.id}/appAvailabilityV2`).then(() => true, (e) => (e.status === 404 ? false : Promise.reject(e)));
  if (!avail) {
    const territories = [];
    for (let next = '/v1/territories?limit=200'; next; ) {
      const page = await get(next);
      territories.push(...page.data.map((t) => t.id));
      next = page.links?.next?.replace('https://api.appstoreconnect.apple.com', '');
    }
    await api('POST', '/v2/appAvailabilities', {
      data: {
        type: 'appAvailabilities',
        attributes: { availableInNewTerritories: true },
        relationships: { app: rel('apps', app.id), territoryAvailabilities: { data: territories.map((t) => ({ type: 'territoryAvailabilities', id: `\${${t}}` })) } },
      },
      included: territories.map((t) => ({
        type: 'territoryAvailabilities',
        id: `\${${t}}`,
        attributes: { available: !NOT_IN.includes(t) },
        relationships: { territory: rel('territories', t) },
      })),
    });
    log(`availability: ${territories.length - NOT_IN.length} territories (not ${NOT_IN.join(', ')}) and new ones`);
  } else log('availability: already set');
}

// ---------------------------------------------------------------- screenshots
async function screenshots() {
  if (!version) die('no version in progress');
  const i = process.argv.indexOf('--dir');
  const dir = i > 0 ? process.argv[i + 1] : path.join(os.homedir(), '.config', 'real', 'appstore', 'screenshots');
  const folder = { 'en-US': 'en', ru: 'ru' };
  const verLocs = (await get(`/v1/appStoreVersions/${version.id}/appStoreVersionLocalizations`)).data;
  for (const [, locale] of Object.entries(LOCALES)) {
    const loc = verLocs.find((l) => l.attributes.locale === locale) || die(`no ${locale} version page: run "listing" first`);
    const files = fs.readdirSync(path.join(dir, folder[locale])).filter((f) => f.endsWith('.png')).sort();
    if (!files.length) die(`no screenshots in ${path.join(dir, folder[locale])}: run screenshots.mjs`);
    // the set for 6.9", emptied, then filled in the files' order
    const sets = (await get(`/v1/appStoreVersionLocalizations/${loc.id}/appScreenshotSets`)).data;
    let set = sets.find((s) => s.attributes.screenshotDisplayType === SCREEN_TYPE);
    if (!set) set = (await api('POST', '/v1/appScreenshotSets', one('appScreenshotSets', null, { screenshotDisplayType: SCREEN_TYPE }, { appStoreVersionLocalization: rel('appStoreVersionLocalizations', loc.id) }))).data;
    for (const old of (await get(`/v1/appScreenshotSets/${set.id}/appScreenshots`)).data) await api('DELETE', `/v1/appScreenshots/${old.id}`);
    for (const f of files) await upload('appScreenshots', 'appScreenshotSet', 'appScreenshotSets', set.id, f, fs.readFileSync(path.join(dir, folder[locale], f)));
    log(`${locale}: ${files.length} screenshots`);
  }
}

// One file into a screenshot or preview set: reserve it, send its parts where Apple says, then mark it uploaded.
async function upload(type, setRel, setType, setId, name, bytes) {
  const item = (await api('POST', `/v1/${type}`, one(type, null, { fileName: name, fileSize: bytes.length }, { [setRel]: rel(setType, setId) }))).data;
  for (const op of item.attributes.uploadOperations) {
    const r = await fetch(op.url, {
      method: op.method,
      headers: Object.fromEntries(op.requestHeaders.map((h) => [h.name, h.value])),
      body: bytes.subarray(op.offset, op.offset + op.length),
    });
    if (!r.ok) die(`uploading ${name}: ${r.status}`);
  }
  await api('PATCH', `/v1/${type}/${item.id}`, one(type, item.id, { uploaded: true, sourceFileChecksum: crypto.createHash('md5').update(bytes).digest('hex') }));
}

// ---------------------------------------------------------------- the app preview (preview.mjs), the same in each language
async function preview() {
  if (!version) die('no version in progress');
  const i = process.argv.indexOf('--file');
  const file = i > 0 ? process.argv[i + 1] : path.join(os.homedir(), '.config', 'real', 'appstore', 'preview.mp4');
  if (!fs.existsSync(file)) die(`no ${file}: run preview.mjs`);
  const bytes = fs.readFileSync(file);
  const verLocs = (await get(`/v1/appStoreVersions/${version.id}/appStoreVersionLocalizations`)).data;
  for (const [, locale] of Object.entries(LOCALES)) {
    const loc = verLocs.find((l) => l.attributes.locale === locale) || die(`no ${locale} version page: run "listing" first`);
    const sets = (await get(`/v1/appStoreVersionLocalizations/${loc.id}/appPreviewSets`)).data;
    let set = sets.find((s) => s.attributes.previewType === PREVIEW_TYPE);
    if (!set) set = (await api('POST', '/v1/appPreviewSets', one('appPreviewSets', null, { previewType: PREVIEW_TYPE }, { appStoreVersionLocalization: rel('appStoreVersionLocalizations', loc.id) }))).data;
    for (const old of (await get(`/v1/appPreviewSets/${set.id}/appPreviews`)).data) await api('DELETE', `/v1/appPreviews/${old.id}`);
    await upload('appPreviews', 'appPreviewSet', 'appPreviewSets', set.id, path.basename(file), bytes);
    log(`${locale}: app preview ${path.basename(file)} (App Store Connect processes it, then it shows on the page)`);
  }
}

// ---------------------------------------------------------------- the build App Review gets
async function attachBuild() {
  if (!version) die('no version in progress');
  const v = marketingVersion();
  const build = (await get(`/v1/builds?filter[app]=${app.id}&filter[preReleaseVersion.version]=${v}&filter[processingState]=VALID&sort=-uploadedDate&limit=1`)).data[0];
  if (!build) die(`no processed build of ${v} yet: ios/release.sh --upload, then wait for App Store Connect's e-mail`);
  await api('PATCH', `/v1/appStoreVersions/${version.id}`, one('appStoreVersions', version.id, null, { build: rel('builds', build.id) }));
  log(`version ${v} gets build ${build.attributes.version}`);
}
