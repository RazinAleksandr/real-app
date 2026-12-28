// The guide: a short "how Real works" card (always open on the main screen, also behind the "?" button) and the
// 40-second demo video (with a voice-over). English and Russian; the language follows the system and can be switched in the card.
import { useEffect, useRef, useSyncExternalStore } from 'react';
import Icon from '../icons.jsx';
import { openMapAt, getState, realSpaces, showSidebarView } from '../state.js';
import { takeTour, showChecklist } from '../tour.js';
import { isApp } from '../app.js';
import { MOD, cx, hostCaps } from '../lib.js';
import { useFocusReturn } from '../focus.js';
import { contactCommands } from '../feedback.js';
import { loadAbout } from '../report.js';

const BASE = import.meta.env.BASE_URL;
const LANG_KEY = 'real.guideLang';

const TEXT = {
  en: {
    title: 'How Real works',
    lead: 'All your coding agents in one place.',
    steps: [
      ['graph', 'Map', 'Space = an area of work, project = one product folder, chat = a session in it. See who is working and who needs you.'],
      ['terminal', 'Open a chat', 'Click a chat: you are in the agent’s real session, not a copy.'],
      ['search', '⌥Space anywhere', 'Type a task: Real opens the right chat with your text typed. Or ask “who needs me?”'],
      ['home', 'Enter a Space', 'Its own desktop: browser tabs, VS Code and agent terminals as you left them.'],
      ['user', 'Agent accounts', 'Choose Claude and Codex accounts per Space. Antigravity uses the same Google account in all Spaces, Qwen Code, Kimi Code and OpenCode the setup made in their chat (/auth, /login, /connect), Orbit Codex’s sign-in or an API key.'],
    ],
    legend: [['open', 'open'], ['working', 'working'], ['needs', 'needs you']],
    demo: 'Watch the video',
    tour: 'Take the tour',
    list: 'Show checklist',
    secs: '40 s',
    help: 'Guide',
    close: 'Close',
    keysInBrowser: `In a browser: ${MOD}K instead of ⌥Space`,
    keysOnWindows: `${MOD}K anywhere in Real`,
  },
  ru: {
    title: 'Как устроен Real',
    lead: 'Все твои coding-агенты — в одном месте.',
    steps: [
      ['graph', 'Карта', 'Пространства → проекты → чаты. Видно, кто работает, а кто ждёт тебя.'],
      ['terminal', 'Открой чат', 'Клик по чату — и ты в настоящей сессии агента, а не в копии.'],
      ['search', '⌥Space откуда угодно', 'Напиши задачу — Real откроет нужный чат с твоим текстом. Или спроси «кому я нужен?»'],
      ['home', 'Войди в пространство', 'Свой рабочий стол: вкладки, VS Code и терминалы агентов — как оставил.'],
      ['user', 'Аккаунты агентов', 'Аккаунты Claude и Codex можно выбрать для каждого пространства. У Antigravity один аккаунт Google на все пространства, у Qwen Code, Kimi Code и OpenCode — настройка, сделанная в их чате (/auth, /login, /connect), Orbit работает со входом Codex или с API-ключом.'],
    ],
    legend: [['open', 'открыт'], ['working', 'работает'], ['needs', 'ждёт тебя']],
    demo: 'Смотреть видео',
    tour: 'Пройти тур',
    list: 'Показать чек-лист',
    secs: '40 с',
    help: 'Гайд',
    close: 'Закрыть',
    contact: { feedback: 'Написать автору…', report: 'Сообщить о проблеме…', support: 'Сообщить по почте…' },
    keysInBrowser: `В браузере: ${MOD}K вместо ⌥Space`,
    keysOnWindows: `${MOD}K в любом месте Real`,
  },
};

// ---- tiny store: language, guide dialog, demo player --------------------------------------------------------

function initialLang() {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved === 'en' || saved === 'ru') return saved;
  } catch { /* storage may be off */ }
  return (navigator.language || '').toLowerCase().startsWith('ru') ? 'ru' : 'en';
}

let store = { lang: initialLang(), guide: false, demo: false };
const subs = new Set();
const set = (patch) => {
  store = { ...store, ...patch };
  subs.forEach((f) => f());
};
const useHelp = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => store);

export const openGuide = () => set({ guide: true });
export const useHelpOpen = () => { const h = useHelp(); return h.guide || h.demo; };

/** Help → Take the Tour: from the start, or from the project step when there is a Space already. */
export function startTour() {
  const st = getState();
  const hasSpaces = realSpaces(st).length > 0;
  set({ guide: false, demo: false });
  if (hasSpaces && !st.isMobile) showSidebarView('space', { toggle: false });
  takeTour(hasSpaces);
}
/** Help → Show Checklist: the "Get started" list in the corner, with what is done so far. */
export function openChecklist() {
  set({ guide: false, demo: false });
  showChecklist();
}
export const openDemo = () => set({ demo: true });
const closeGuide = () => set({ guide: false });
const closeDemo = () => set({ demo: false });
export function setGuideLang(lang) {
  try { localStorage.setItem(LANG_KEY, lang); } catch { /* ignore */ }
  set({ lang });
}
export const useGuideLang = () => useHelp().lang;

// ---- pieces ---------------------------------------------------------------------------------------------------

function LangSwitch({ lang }) {
  return (
    <span className="guide-lang" role="group" aria-label="Language">
      {['en', 'ru'].map((l) => (
        <button type="button" key={l} className={cx(l === lang && 'on')} aria-pressed={l === lang} onClick={() => setGuideLang(l)}>
          {l.toUpperCase()}
        </button>
      ))}
    </span>
  );
}

/** The guide body: steps, the status legend and the demo button. */
export function GuideCard({ className }) {
  const { lang } = useHelp();
  const t = TEXT[lang];
  const onWindows = hostCaps.host === 'windows'; // no palette over other apps there
  return (
    <section className={cx('guide', className)} aria-labelledby="guide-title">
      <header className="guide-head">
        <h2 id="guide-title">{t.title}</h2>
        <LangSwitch lang={lang} />
      </header>
      <p className="guide-lead">{t.lead}</p>
      <ol className="guide-steps">
        {t.steps.filter(([icon]) => icon !== 'home' || hostCaps.windows).map(([icon, title, body], i) => ( // Enter a Space: on a Mac
          <li key={title}>
            <span className="guide-ico"><Icon name={icon} size={14} /></span>
            <span>
              <b>{onWindows && icon === 'search' ? t.keysOnWindows : title}</b>
              <span className="guide-body">{body}</span>
              {i === 0 && (
                <button type="button" className="guide-link" onClick={() => { closeGuide(); openMapAt(); }}>
                  {lang === 'ru' ? 'Открыть карту' : 'Open the Map'} <span className="muted">{MOD}G</span>
                </button>
              )}
            </span>
          </li>
        ))}
      </ol>
      <div className="guide-legend">
        {t.legend.map(([k, label]) => (
          <span key={k}><i className={`gl-dot gl-${k}`} />{label}</span>
        ))}
      </div>
      {!isApp() && !onWindows && <p className="guide-note muted small">{t.keysInBrowser}</p>}
      <div className="guide-actions">
        <button type="button" className="btn primary guide-demo" onClick={openDemo}>
          <Icon name="play" size={12} /> {t.demo} <span className="guide-secs">· {t.secs}</span>
        </button>
        <button type="button" className="btn guide-tour" onClick={startTour}>{t.tour}</button>
        <button type="button" className="btn guide-list" onClick={openChecklist}>{t.list}</button>
      </div>
    </section>
  );
}

/** The "?" button for the title bar. */
export function HelpButton() {
  const { lang } = useHelp();
  return (
    <button type="button" className="help-btn" onClick={openGuide} title={TEXT[lang].help} aria-label={TEXT[lang].help}>
      ?
    </button>
  );
}

function useEsc(active, onEsc) {
  useEffect(() => {
    if (!active) return undefined;
    const h = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onEsc(); } };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [active, onEsc]);
}

/** Guide dialog and demo player; mounted once in App. */
export function HelpLayer() {
  const { lang, guide, demo } = useHelp();
  const video = useRef(null);
  const box = useRef(null); // the one that is open
  const close = useRef(null); // its Close has the keyboard
  useEsc(guide && !demo, closeGuide);
  useEsc(demo, closeDemo);
  useFocusReturn(box, guide && !demo);
  useFocusReturn(box, demo);
  useEffect(() => { if (guide) loadAbout(); }, [guide]); // for Report a Problem
  useEffect(() => close.current?.focus({ preventScroll: true }), [guide, demo]);
  useEffect(() => {
    if (demo) video.current?.play?.().catch(() => { /* autoplay may be blocked: controls are shown */ });
  }, [demo, lang]);
  return (
    <>
      {guide && !demo && (
        <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && closeGuide()}>
          <div ref={box} className="modal guide-modal" role="dialog" aria-label={TEXT[lang].title}>
            <GuideCard />
            <div className="guide-modal-foot">
              {contactCommands().map((c) => (
                <button key={c.id} type="button" className="btn" onClick={() => (c.id === 'feedback' && closeGuide(), c.run())}>{TEXT[lang].contact?.[c.id] || c.label}</button>
              ))}
              <span className="spacer" />
              <button type="button" className="btn" ref={close} onClick={closeGuide}>{TEXT[lang].close}</button>
            </div>
          </div>
        </div>
      )}
      {demo && (
        <div className="demo-backdrop" onMouseDown={(e) => e.target === e.currentTarget && closeDemo()}>
          <div ref={box} className="demo-player" role="dialog" aria-label={TEXT[lang].demo}>
            <video
              ref={video}
              key={lang}
              src={`${BASE}demo/real-guide-${lang}.mp4`}
              poster={`${BASE}demo/real-guide-${lang}-poster.png`}
              controls
              playsInline
              autoPlay
            />
            <button type="button" className="demo-close" ref={close} onClick={closeDemo} title={`${TEXT[lang].close} (Esc)`} aria-label={TEXT[lang].close}>
              <Icon name="close" size={14} />
            </button>
          </div>
        </div>
      )}
    </>
  );
}
