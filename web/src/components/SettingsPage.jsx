// Settings (⌘,): an editor tab with a search field, a list of sections and rows of controls. Every change applies
// at once and is saved. A changed row shows a mark and a reset button, as in VS Code.
import { useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import { useApp, setState, setTheme, updateSettings, resetSettings, setDefaultPermissions, toast, openWhatsNew, openAddAccount, openUsage, openConnectServer, openConnectPhone, renameMachine, removeMachine, machineStatus } from '../state.js';
import { RELAY_MODE } from '../api.js';
import { TIDY_DAYS, setTidy } from '../tidy.js';
import { DEFAULTS, LIMITS, FONT_PRESETS, fontLabel, clampSetting, isFontInstalled, termFontFamily } from '../settings.js';
import {
  appHost, isApp, zoomApp, updateApp, canTryDemo, tryDemo, leaveDemo, setPaletteShortcut, shortcutKeys, clearPaletteShortcutMessage, PALETTE_SHORTCUT, setAppIcon,
} from '../app.js';
import { setGuideLang, useGuideLang, openGuide, openDemo } from './Guide.jsx';
import { Kbd } from './common.jsx';
import { PERMISSIONS, usePermissions } from './Permissions.jsx';
import { AGENT_KINDS, AGENT_NAMES, cx, isMac, MOD, IN_DEMO } from '../lib.js';
import { APP_ICONS } from '../app-icons.js';
import { starNow, openRepo } from '../star.js';
import { REPORT_LABEL, BY_EMAIL_LABEL, loadAbout, openReport, openSupport } from '../report.js';

const SECTIONS = [
  ['general', 'General', 'settings'],
  ['appearance', 'Appearance', 'sun'],
  ['terminal', 'Terminal', 'terminal'],
  ['chats', 'Chats', 'chat'],
  ['machines', 'Computers', 'globe'],
  ['notifications', 'Notifications', 'bell'],
  ['keys', 'Keyboard Shortcuts', 'keyboard'],
  ['about', 'About', 'info'],
];

const pct = (z) => `${Math.round(z * 100)}%`;
const CUSTOM = '\u0000custom';
const ZOOM_KEYS = isMac ? '⌘+, ⌘− and ⌘0' : 'Ctrl+Plus, Ctrl+Minus and Ctrl+0';

// ---------------------------------------------------------------- controls

// Another computer in this Real: its name (Rename… edits it in place) and Remove (a second click confirms).
function MachineControls({ mc }) {
  const [name, setName] = useState(null);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    if (!confirm) return undefined;
    const t = setTimeout(() => setConfirm(false), 3000);
    return () => clearTimeout(t);
  }, [confirm]);
  if (name != null) {
    const save = () => {
      if (name.trim() && name.trim() !== mc.name) renameMachine(mc.id, name.trim());
      setName(null);
    };
    return (
      <span className="sp-btns">
        <input
          className="input mc-name"
          aria-label={`New name for ${mc.name}`}
          value={name}
          autoFocus
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') save();
            if (e.key === 'Escape') setName(null);
          }}
          onBlur={save}
        />
      </span>
    );
  }
  return (
    <span className="sp-btns">
      <button type="button" className="btn small" onClick={() => setName(mc.name)}>Rename…</button>
      <button type="button" className={cx('btn small', confirm && 'danger')} onClick={() => (confirm ? removeMachine(mc.id) : setConfirm(true))}>
        {confirm ? 'Click again to remove' : 'Remove'}
      </button>
    </span>
  );
}

function Segmented({ value, options, onChange, label }) {
  return (
    <div className="sp-seg" role="radiogroup" aria-label={label}>
      {options.map(([v, l]) => (
        <button key={String(v)} type="button" role="radio" aria-checked={v === value} className={cx(v === value && 'on')} onClick={() => onChange(v)}>
          {l}
        </button>
      ))}
    </div>
  );
}

// The app's icons as pictures: one stop for Tab, arrows move the choice, as in any radio group.
function IconPicker({ value, onChange }) {
  const onKey = (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const at = APP_ICONS.findIndex((i) => i.id === value);
    const next = (at + step + APP_ICONS.length) % APP_ICONS.length;
    e.currentTarget.children[next].focus();
    onChange(APP_ICONS[next].id);
  };
  return (
    <div className="sp-icons" role="radiogroup" aria-label="App Icon" onKeyDown={onKey}>
      {APP_ICONS.map(({ id, name }) => (
        <button key={id} type="button" role="radio" aria-checked={id === value} tabIndex={id === value ? 0 : -1} className={cx(id === value && 'on')} onClick={() => onChange(id)}>
          <img src={`${import.meta.env.BASE_URL}app-icons/${id}.png`} alt="" width="64" height="64" loading="lazy" />
          <span>{name}</span>
        </button>
      ))}
    </div>
  );
}

function Toggle({ checked, onChange, label }) {
  return (
    <button type="button" role="switch" aria-checked={!!checked} aria-label={label} className={cx('sp-switch', checked && 'on')} onClick={() => onChange(!checked)}>
      <span />
    </button>
  );
}

function Stepper({ value, onChange, min, max, step, format = String, label }) {
  const dec = (String(step).split('.')[1] || '').length;
  const [text, setText] = useState(null);
  const commit = (v) => {
    setText(null);
    const n = Number(String(v).replace(',', '.'));
    if (Number.isFinite(n)) onChange(n);
  };
  return (
    <div className="sp-stepper" aria-label={label}>
      <button type="button" aria-label={`Decrease ${label}`} disabled={value <= min} onClick={() => onChange(Number((value - step).toFixed(dec)))}>
        <Icon name="minus" size={12} />
      </button>
      <input
        aria-label={label}
        value={text ?? format(value)}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => text != null && commit(text)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit(e.currentTarget.value);
          if (e.key === 'Escape') setText(null);
        }}
      />
      <button type="button" aria-label={`Increase ${label}`} disabled={value >= max} onClick={() => onChange(Number((value + step).toFixed(dec)))}>
        <Icon name="plus" size={12} />
      </button>
    </div>
  );
}

function FontPicker({ value }) {
  const isPreset = FONT_PRESETS.includes(value);
  const [custom, setCustom] = useState(!isPreset);
  const [text, setText] = useState(isPreset ? '' : value);
  useEffect(() => {
    if (!FONT_PRESETS.includes(value)) {
      setCustom(true);
      setText(value);
    }
  }, [value]);
  const missing = custom && text.trim() && !isFontInstalled(text.trim());
  return (
    <div className="sp-font">
      <select
        className="sp-select"
        aria-label="Font family"
        value={custom ? CUSTOM : value}
        onChange={(e) => {
          if (e.target.value === CUSTOM) {
            setCustom(true);
            return;
          }
          setCustom(false);
          updateSettings({ termFont: e.target.value });
        }}
      >
        {FONT_PRESETS.map((f) => {
          const ok = isFontInstalled(f);
          return (
            <option key={f || 'system'} value={f} disabled={!ok}>
              {fontLabel(f)}{ok ? '' : ' (not installed)'}
            </option>
          );
        })}
        <option value={CUSTOM}>Other font…</option>
      </select>
      {custom && (
        <input
          className="input sp-font-name"
          aria-label="Font name"
          placeholder="Font name, e.g. Berkeley Mono"
          value={text}
          autoFocus={!text}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => updateSettings({ termFont: text.trim() })}
          onKeyDown={(e) => e.key === 'Enter' && updateSettings({ termFont: text.trim() })}
        />
      )}
      {missing && <span className="sp-warn">Not found on this {isMac ? 'Mac' : 'computer'}: the system font is used instead.</span>}
    </div>
  );
}

function TerminalPreview({ settings }) {
  const style = {
    fontFamily: termFontFamily(settings),
    fontSize: `${settings.fontSize}px`,
    fontWeight: settings.termFontWeight,
    lineHeight: settings.termLineHeight,
    letterSpacing: `${settings.termLetterSpacing}px`,
  };
  return (
    <div className="sp-preview" style={style} aria-label="Terminal preview">
      <div><span className="t-accent">✻</span> <b>Welcome to Claude Code</b></div>
      <div><span className="t-muted">❯</span> Add a dark mode toggle to the header</div>
      <div><span className="t-ok">⏺</span> Update(<span className="t-accent">src/Header.tsx</span>)</div>
      <div className="t-muted">  0O 1lI |{'{}'}[]() =&gt; != === ~ ←→ «Привет»</div>
      <div>
        <span className="t-muted">❯</span> <span className={cx('sp-cursor', `c-${settings.termCursor}`, settings.termCursorBlink && 'blink')}>&nbsp;</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- rows

function shortcuts(app, mac) {
  return [
    ['Command palette', ['Mod', 'K']],
    mac && ['Palette from any app', null], // PaletteShortcutKeys: the user can change it
    ['New chat', ['Mod', 'N']],
    ['Map', ['Mod', 'G']],
    ['Inbox', ['Mod', 'I']],
    ['Settings', ['Mod', ',']],
    ['Show or hide the sidebar', ['Mod', 'B']],
    ['Go to tab 1 – 9', ['Mod', '1…9']],
    ['Next / previous tab', ['Mod', '⇧', ']  [']],
    ['Close tab', ['Mod', 'W']],
    ['Close all tabs', isMac ? ['⌥', 'Mod', 'W'] : ['Mod', '⌥', 'W']],
    ['Move tab to the other side', ['Mod', '\\']],
    [app ? 'Zoom in / out / actual size' : 'Browser zoom in / out / reset', ['Mod', '+  −  0']],
    ['New line in a chat', ['⇧', 'Enter']],
    ['Send from the palette without opening the chat', ['Mod', 'Enter']],
    ['Close a dialog or the palette', ['Esc']],
  ].filter(Boolean);
}

// Real.app on the Mac: the palette's shortcut over any app, as a button. A click records the next key combination (Esc
// cancels); the app checks it, registers it at once and answers (orbitApp.paletteShortcut), which updates the row.
const MODIFIER_KEYS = new Set(['Meta', 'Alt', 'Control', 'Shift', 'CapsLock', 'Fn', 'OS']);
function PaletteShortcutKeys() {
  const sc = useApp((st) => st.paletteShortcut) || { name: PALETTE_SHORTCUT, state: 'registered', message: '' };
  const [recording, setRecording] = useState(false);
  const button = useRef(null);
  const typed = useRef(false); // the key that was just recorded must not click the button too (Space, Enter)
  useEffect(() => {
    if (recording) button.current?.focus(); // WebKit does not focus a clicked button
  }, [recording]);
  const record = (on) => {
    if (on) clearPaletteShortcutMessage();
    setRecording(on);
  };
  const onKeyDown = (e) => {
    if (!recording) return;
    e.preventDefault();
    e.stopPropagation();
    const mods = e.metaKey || e.altKey || e.ctrlKey || e.shiftKey;
    if (e.key === 'Escape' && !mods) return record(false);
    if (e.repeat || MODIFIER_KEYS.has(e.key)) return undefined;
    typed.current = true;
    record(false);
    setPaletteShortcut({ action: 'set', code: e.code, meta: e.metaKey, alt: e.altKey, ctrl: e.ctrlKey, shift: e.shiftKey });
    return undefined;
  };
  const onClick = () => {
    if (typed.current) typed.current = false;
    else record(!recording);
  };
  const off = sc.state === 'off';
  return (
    <div className="sp-shortcut">
      <span className="sp-shortcut-row">
        <button
          ref={button}
          type="button"
          className={cx('sp-shortcut-key', recording && 'recording', off && !recording && 'off')}
          data-records-keys={recording ? '' : undefined}
          title={recording ? 'Esc cancels.' : 'Click, then type the new shortcut.'}
          aria-label={recording ? 'Type a shortcut' : `Palette from any app: ${off ? 'off' : sc.name}. Change`}
          onClick={onClick}
          onKeyDown={onKeyDown}
          onKeyUp={(e) => {
            if (!typed.current) return;
            e.preventDefault();
            setTimeout(() => (typed.current = false));
          }}
          onBlur={() => record(false)}
        >
          {recording ? 'Type a shortcut…' : off ? 'Off' : <Kbd>{shortcutKeys(sc.name)}</Kbd>}
        </button>
        {recording ? <span className="sp-shortcut-hint">Esc cancels</span> : !off && (
          <button type="button" className="btn small" onClick={() => setPaletteShortcut({ action: 'off' })}>Turn Off</button>
        )}
      </span>
      {!recording && sc.message && <span className="sp-warn" role="status">{sc.message}</span>}
    </div>
  );
}

// Star Real with the user's gh; without it, a toast whose button opens the repository (a click may open a window).
async function starFromSettings() {
  if (await starNow()) return toast({ kind: 'success', title: 'Real is starred on GitHub', body: 'Thank you! It helps other developers find it.' });
  toast({
    kind: 'info',
    title: 'Could not star with gh',
    body: 'The GitHub CLI is missing or signed out. Star Real on its GitHub page instead.',
    timeout: 12000,
    actions: [{ label: 'Open GitHub', run: openRepo }],
  });
}

function useRows() {
  const s = useApp((st) => st.settings);
  const theme = useApp((st) => st.theme);
  const zoom = useApp((st) => st.zoom);
  const version = useApp((st) => st.version);
  const fixtures = useApp((st) => st.fixtures);
  const reason = useApp((st) => st.fixturesReason);
  const events = useApp((st) => st.events);
  const machines = useApp((st) => st.machines);
  const tidy = useApp((st) => st.tidy);
  const lang = useGuideLang();
  const paletteKeys = useApp((st) => st.paletteShortcut);
  const appIcon = useApp((st) => st.appIcon);
  const app = isApp();
  const mac = appHost() === 'mac';
  const permissions = usePermissions();
  const customArgs = AGENT_KINDS.filter((k) => permissions?.agents[k]?.custom).map((k) => AGENT_NAMES[k]);

  return useMemo(() => {
    const setting = (key, extra) => ({
      modified: s[key] !== DEFAULTS[key],
      reset: () => resetSettings([key]),
      ...extra,
    });
    const num = (key, label, desc, format) =>
      setting(key, {
        id: key,
        label,
        desc,
        control: (
          <Stepper
            label={label}
            value={Number(s[key])}
            {...LIMITS[key]}
            format={format}
            onChange={(v) => updateSettings({ [key]: clampSetting(key, v) })}
          />
        ),
      });
    const askNotify = async () => {
      if (!('Notification' in window)) return toast({ kind: 'error', title: 'Notifications are not supported here' });
      if (s.desktopNotify) return updateSettings({ desktopNotify: false });
      const p = await Notification.requestPermission();
      if (p === 'granted') updateSettings({ desktopNotify: true });
      else toast({ kind: 'warn', title: 'Notifications blocked', body: 'Allow notifications for this site in the browser settings.' });
      return undefined;
    };

    return [
      // general
      {
        section: 'general',
        id: 'guideLang',
        label: 'Language of the guide',
        desc: 'The "How Real works" card and the video.',
        keywords: 'english russian язык',
        control: <Segmented label="Language" value={lang} options={[['en', 'English'], ['ru', 'Русский']]} onChange={setGuideLang} />,
      },
      setting('showGuide', {
        section: 'general',
        id: 'showGuide',
        label: 'Show the guide on the main screen',
        desc: 'Next to the start keys when no tab is open. The ? in the title bar always opens it.',
        keywords: 'help welcome',
        control: <Toggle label="Show the guide" checked={s.showGuide} onChange={(v) => updateSettings({ showGuide: v })} />,
      }),
      {
        section: 'general',
        id: 'accounts',
        label: 'Accounts',
        desc: 'Choose Claude and Codex accounts per Space. Antigravity shares one Google account across Spaces, Qwen Code, Kimi Code, OpenCode and Orbit their own setup. Usage shows each account’s limits.',
        keywords: 'claude codex antigravity google agy qwen kimi opencode orbit sign in login organization team usage limits',
        control: (
          <span className="sp-btns">
            <button type="button" className="btn small sp-add-account" onClick={() => openAddAccount('claude')}>
              Add Account…
            </button>
            <button type="button" className="btn small" onClick={openUsage}>
              Open Usage
            </button>
          </span>
        ),
      },
      // appearance
      {
        section: 'appearance',
        id: 'theme',
        label: 'Theme',
        desc: `Dark, light (Solarized) or as ${isMac ? 'macOS' : 'your system'} is set.`,
        keywords: 'dark light color colour mode',
        modified: theme !== 'system',
        reset: () => setTheme('system'),
        control: <Segmented label="Theme" value={theme} options={[['system', 'System'], ['dark', 'Dark'], ['light', 'Light']]} onChange={setTheme} />,
      },
      {
        section: 'appearance',
        id: 'layout',
        label: 'Layout',
        desc: 'Automatic: desktop in a wide window, mobile in a narrow one. Mobile: the simpler layout in a wide window too, your chats in one list and the open one beside it, without tabs. The switch at the top left, after Real, does the same.',
        keywords: 'mobile phone ipad tablet touch desktop mode switch narrow wide',
        modified: s.layout !== 'auto',
        reset: () => resetSettings(['layout']),
        control: <Segmented label="Layout" value={s.layout} options={[['auto', 'Automatic'], ['mobile', 'Mobile']]} onChange={(layout) => updateSettings({ layout })} />,
      },
      ...(appIcon ? [{
        section: 'appearance',
        id: 'appIcon',
        label: 'App Icon',
        desc: mac
          ? 'The Dock shows it. Finder and Spotlight, and the Dock when Real is closed and not kept there, show Classic.'
          : 'The window, the taskbar, the notification area and your shortcuts to Real show it. The installer and Installed apps show Classic.',
        keywords: 'logo dock taskbar shortcut picture look classic',
        wide: true,
        modified: appIcon !== 'classic',
        reset: () => setAppIcon('classic'),
        control: <IconPicker value={appIcon} onChange={setAppIcon} />,
      }] : []),
      app
        ? {
            section: 'appearance',
            id: 'zoom',
            label: 'Zoom',
            desc: `Makes the whole interface larger or smaller: ${ZOOM_KEYS} work anywhere in Real.`,
            keywords: 'scale size bigger smaller interface ui',
            modified: zoom != null && Math.abs(zoom - 1) > 0.001,
            reset: () => zoomApp('reset'),
            control: (
              <div className="sp-stepper">
                <button type="button" aria-label="Zoom out" disabled={zoom != null && zoom <= 0.5} onClick={() => zoomApp('out')}>
                  <Icon name="minus" size={12} />
                </button>
                <span className="sp-zoom-value">{zoom == null ? '—' : pct(zoom)}</span>
                <button type="button" aria-label="Zoom in" disabled={zoom != null && zoom >= 2} onClick={() => zoomApp('in')}>
                  <Icon name="plus" size={12} />
                </button>
              </div>
            ),
          }
        : {
            section: 'appearance',
            id: 'zoom',
            label: 'Zoom',
            desc: `In a browser, use its own zoom: ${ZOOM_KEYS}. The Real app has these keys too.`,
            keywords: 'scale size bigger smaller interface ui',
            control: <span className="muted small">Browser zoom</span>,
          },
      // terminal
      setting('termFont', {
        section: 'terminal',
        id: 'termFont',
        label: 'Font',
        desc: 'The font of every chat. Fonts that are not installed are greyed out.',
        keywords: 'family typeface monospace jetbrains fira menlo шрифт',
        control: <FontPicker value={s.termFont} />,
      }),
      { ...num('fontSize', 'Font size', 'In points, before zoom.', (v) => `${v}`), section: 'terminal', keywords: 'text bigger smaller' },
      setting('termFontWeight', {
        section: 'terminal',
        id: 'termFontWeight',
        label: 'Font weight',
        desc: 'Bold text gets heavier with it.',
        keywords: 'bold light thin',
        control: (
          <Segmented
            label="Font weight"
            value={s.termFontWeight}
            options={[['300', 'Light'], ['normal', 'Regular'], ['500', 'Medium'], ['600', 'Semibold']]}
            onChange={(v) => updateSettings({ termFontWeight: v })}
          />
        ),
      }),
      { ...num('termLineHeight', 'Line height', 'Space between lines, as a multiple of the font size.', (v) => v.toFixed(2)), section: 'terminal', keywords: 'spacing leading' },
      { ...num('termLetterSpacing', 'Letter spacing', 'Extra pixels between characters.', (v) => `${v} px`), section: 'terminal', keywords: 'tracking spacing' },
      setting('termCursor', {
        section: 'terminal',
        id: 'termCursor',
        label: 'Cursor',
        keywords: 'caret block bar underline',
        control: (
          <Segmented
            label="Cursor"
            value={s.termCursor}
            options={[['block', 'Block'], ['bar', 'Bar'], ['underline', 'Underline']]}
            onChange={(v) => updateSettings({ termCursor: v })}
          />
        ),
      }),
      setting('termCursorBlink', {
        section: 'terminal',
        id: 'termCursorBlink',
        label: 'Blinking cursor',
        keywords: 'caret blink',
        control: <Toggle label="Blinking cursor" checked={s.termCursorBlink} onChange={(v) => updateSettings({ termCursorBlink: v })} />,
      }),
      setting('termScrollback', {
        section: 'terminal',
        id: 'termScrollback',
        label: 'Scrollback',
        desc: 'Lines kept above the screen in an open chat.',
        keywords: 'history buffer lines',
        control: (
          <select className="sp-select" aria-label="Scrollback" value={s.termScrollback} onChange={(e) => updateSettings({ termScrollback: Number(e.target.value) })}>
            {[1000, 5000, 10000, 50000].map((n) => (
              <option key={n} value={n}>{n.toLocaleString('en-US')} lines</option>
            ))}
          </select>
        ),
      }),
      ...(isMac ? [setting('termOptionMeta', {
        section: 'terminal',
        id: 'termOptionMeta',
        label: 'Option key as Meta',
        desc: '⌥ sends Esc + key (word jumps in shells). Off: ⌥ types special characters.',
        keywords: 'alt option meta keyboard',
        control: <Toggle label="Option key as Meta" checked={s.termOptionMeta} onChange={(v) => updateSettings({ termOptionMeta: v })} />,
      })] : []),
      { section: 'terminal', id: 'preview', label: 'Preview', wide: true, control: <TerminalPreview settings={s} /> },
      // chats
      {
        section: 'chats',
        id: 'permissions',
        label: 'Permissions of new chats',
        desc: `Ask: the agent asks before edits and commands. Auto: it does routine actions itself and asks about risky ones; where the agent or account has no Auto, it asks. Full Access: it never asks. New Chat can choose another for one chat.${
          customArgs.length ? ` ${customArgs.join(' and ')} use${customArgs.length > 1 ? '' : 's'} the arguments in config.json instead.` : ''}`,
        keywords: 'permissions ask auto full access approve sandbox yolo dangerously skip bypass',
        control: <Segmented label="Permissions of new chats" value={permissions?.mode} options={PERMISSIONS} onChange={setDefaultPermissions} />,
      },
...(tidy ? [{
        section: 'chats',
        id: 'tidyDays',
        label: 'Tidy up chats not used for',
        desc: 'Real suggests to archive them, and tries with one message or chats without their folder after 3 days. Pinned chats and the ones you have open always stay. Nothing is deleted.',
        keywords: 'archive old clean tidy up quiet days never',
        control: <Segmented label="Tidy up chats not used for" value={tidy.days} options={TIDY_DAYS} onChange={(days) => setTidy({ days })} />,
      }, {
        section: 'chats',
        id: 'tidyAuto',
        label: 'Archive old chats by itself',
        desc: 'Once a day, without asking. The orb’s panel shows one line, with Undo.',
        keywords: 'archive automatic tidy up daily',
        control: <Toggle label="Archive old chats by itself" checked={tidy.auto && tidy.days > 0} onChange={(auto) => tidy.days > 0 && setTidy({ auto })} />,
      }] : []),
      setting('showAll', {
        section: 'chats',
        id: 'showAll',
        label: 'Show older dormant chats',
        desc: 'By default only recently active and pinned chats are listed.',
        keywords: 'history archive old',
        control: <Toggle label="Show older dormant chats" checked={s.showAll} onChange={(v) => updateSettings({ showAll: v })} />,
      }),
      setting('showOther', {
        section: 'chats',
        id: 'showOther',
        label: 'Show the "Other" Space',
        desc: 'Chats whose folder is outside every Space root.',
        keywords: 'other space',
        control: <Toggle label='Show the "Other" Space' checked={s.showOther} onChange={(v) => updateSettings({ showOther: v })} />,
      }),
      // Computers: not on a phone that reaches this Real through the relay (it cannot add any)
      ...(RELAY_MODE
        ? []
        : [
            ...machines.map((mc) => ({
              section: 'machines',
              id: `machine:${mc.id}`,
              label: mc.name,
              desc: (
                <>
                  <span className={cx('mc-dot', mc.status)} />
                  {machineStatus(mc)}
                  {mc.version ? ` · Real ${mc.version}` : ''}
                </>
              ),
              keywords: 'computer machine server remote',
              control: <MachineControls mc={mc} />,
            })),
            {
              section: 'machines',
              id: 'addMachine',
              label: machines.length ? 'Another computer' : 'Other computers',
              desc: 'Spaces and chats of Real on another computer, here next to these. Real connects over SSH with your keys, or takes the link orbit pair prints there.',
              keywords: 'computer machine server remote pair link orbit pair add connect ssh',
              control: (
                <button type="button" className="btn small mc-add" onClick={() => openConnectServer()}>
                  Add Computer…
                </button>
              ),
            },
            {
              section: 'machines',
              id: 'connectPhone',
              label: 'iPhone',
              desc: 'Real for iPhone reaches this computer through the relay, end-to-end encrypted: scan the QR code with it.',
              keywords: 'iphone phone pair qr code relay mobile connect',
              control: (
                <button type="button" className="btn small mc-phone" onClick={() => openConnectPhone()}>
                  Connect iPhone…
                </button>
              ),
            },
          ]),
      // notifications
      app
        ? {
            section: 'notifications',
            id: 'notify',
            label: mac ? 'macOS notifications' : 'Windows notifications',
            desc: `Real tells you when a chat needs input, or when it finishes after at least 20 s of work. ${mac ? 'Sound, banners and Focus are set in System Settings.' : 'Sound and banners are set in Windows Settings → System → Notifications.'}`,
            keywords: 'alert banner sound',
            control: mac ? (
              <a className="btn small" href="x-apple.systempreferences:com.apple.Notifications-Settings.extension">
                Open System Settings
              </a>
            ) : null,
          }
        : setting('desktopNotify', {
            section: 'notifications',
            id: 'desktopNotify',
            label: 'Desktop notifications',
            desc: 'When a chat needs input or finishes while Real is in the background.',
            keywords: 'alert banner',
            control: <Toggle label="Desktop notifications" checked={s.desktopNotify} onChange={askNotify} />,
          }),
      // keyboard
      ...shortcuts(app, mac).map(([label, keys]) => ({
        section: 'keys',
        id: `key:${label}`,
        label,
        keywords: 'shortcut hotkey',
        control: keys ? <Kbd>{keys}</Kbd> : <PaletteShortcutKeys />,
        compact: true,
        ...(!keys && {
          modified: !!paletteKeys && (paletteKeys.state === 'off' || paletteKeys.name !== PALETTE_SHORTCUT),
          reset: () => setPaletteShortcut({ action: 'reset' }),
          resetTitle: `Reset to ${PALETTE_SHORTCUT}`,
        }),
      })),
      // about
      {
        section: 'about',
        id: 'about',
        label: 'Real',
        wide: true,
        keywords: 'version server token star github update upgrade report problem bug issue support email',
        control: (
          <div className="sp-about">
            <div className="kv">
              <span>Version</span>
              <span>{version || '—'}</span>
              <span>Server</span>
              <span>{fixtures ? `Fixtures (${reason})` : 'Live'} · events {events}</span>
              <span>Token</span>
              <span>{localStorage.getItem('orbit.token') ? 'stored' : 'none (loopback)'}</span>
              {app && (
                <>
                  <span>Updates</span>
                  <span className="sp-update">
                    <UpdateRow />
                  </span>
                </>
              )}
            </div>
            <div className="sp-about-btns">
              <button type="button" className="btn small" onClick={openGuide}>Open the guide</button>
              <button type="button" className="btn small" onClick={openDemo}>Watch the video</button>
              {canTryDemo() && <button type="button" className="btn small" onClick={tryDemo} title="A sample Real to look around in, without an agent signed in">Try the Demo</button>}
              {IN_DEMO && <button type="button" className="btn small" onClick={() => leaveDemo()}>Leave the Demo</button>}
              <button type="button" className="btn small" onClick={openReport} title="Opens GitHub's bug form in the browser, with the versions filled in. You send it.">{REPORT_LABEL}</button>
              <button type="button" className="btn small" onClick={openSupport} title="Opens the support page, with an email address">{BY_EMAIL_LABEL}</button>
              <button type="button" className="btn small sp-star" onClick={starFromSettings}>
                <Icon name="star" size={12} /> Star on GitHub
              </button>
            </div>
          </div>
        ),
      },
    ];
  }, [s, theme, zoom, version, fixtures, reason, events, machines, lang, app, paletteKeys, appIcon, permissions]);
}

// Real.app's own update (Updater.swift): where it is, and the one button that moves it on. The version from the
// Microsoft Store (Windows) is updated by the Store.
const UPDATE_TEXT = {
  checking: () => 'Checking…',
  upToDate: (u) => `Up to date (${u.current})`,
  available: (u) => `Real ${u.version} is available`,
  downloading: (u) => `Downloading ${u.version}…`,
  ready: (u) => `Real ${u.version} is ready`,
  failed: (u) => u.message || 'The last check failed',
};
function UpdateRow() {
  const u = useApp((st) => st.appUpdate);
  const phase = u?.phase || 'idle';
  const text = u?.store ? 'The Microsoft Store updates Real' : UPDATE_TEXT[phase]?.(u) || 'Checked every 6 hours';
  const button =
    u?.store ? ['Open Microsoft Store', 'store']
      : phase === 'available' && u.canInstall ? ['Update', 'download']
      : phase === 'available' ? ['Release page', 'notes']
      : phase === 'ready' ? ['Restart to update', 'install']
      : phase === 'checking' || phase === 'downloading' ? null
      : ['Check now', 'check'];
  return (
    <>
      <span className="sp-update-text">{text}</span>
      {button && (
        <button type="button" className="btn small" onClick={() => updateApp(button[1])}>
          {button[0]}
        </button>
      )}
      {(phase === 'available' || phase === 'ready') && u.notes && (
        <button type="button" className="btn small" onClick={openWhatsNew}>
          What's new
        </button>
      )}
    </>
  );
}

// ---------------------------------------------------------------- page

function matches(row, sectionTitle, words) {
  if (!words.length) return true;
  const hay = `${row.label} ${row.desc || ''} ${row.keywords || ''} ${sectionTitle}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

export default function SettingsPage() {
  const rows = useRows();
  const [query, setQuery] = useState('');
  const [current, setCurrent] = useState('general');
  const [confirmReset, setConfirmReset] = useState(false);
  const body = useRef(null);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const visible = SECTIONS.map(([id, title, icon]) => ({
    id,
    title,
    icon,
    rows: rows.filter((r) => r.section === id && matches(r, title, words)),
  })).filter((sec) => sec.rows.length);
  const anyModified = rows.some((r) => r.modified);

  useEffect(() => void loadAbout(), []); // for Report a Problem

  const row = useApp((st) => st.settingsRow);
  useEffect(() => {
    const el = row && body.current?.querySelector(`[data-setting="${row}"]`);
    if (!el) return;
    setState({ settingsRow: null });
    el.scrollIntoView({ block: 'center' });
    (el.querySelector('.sp-control [tabindex="0"]') || el.querySelector('.sp-control button'))?.focus();
  }, [row]);

  useEffect(() => {
    if (!confirmReset) return undefined;
    const t = setTimeout(() => setConfirmReset(false), 3000);
    return () => clearTimeout(t);
  }, [confirmReset]);

  // the section in view drives the highlight in the list
  const onScroll = () => {
    const el = body.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top + 24;
    let id = visible[0]?.id;
    for (const sec of el.querySelectorAll('.sp-section')) if (sec.getBoundingClientRect().top <= top) id = sec.dataset.id;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2) id = visible[visible.length - 1]?.id;
    if (id && id !== current) setCurrent(id);
  };
  const jump = (id) => {
    setCurrent(id);
    body.current?.querySelector(`.sp-section[data-id="${id}"]`)?.scrollIntoView({ block: 'start' });
  };
  const resetAll = () => {
    if (!confirmReset) return setConfirmReset(true);
    setConfirmReset(false);
    resetSettings();
    setTheme('system');
    if (isApp()) zoomApp('reset');
    if (rows.some((r) => r.id === 'appIcon' && r.modified)) setAppIcon('classic');
    if (appHost() === 'mac') setPaletteShortcut({ action: 'reset' });
    toast({ title: 'Settings restored to defaults' });
    return undefined;
  };

  return (
    <div className="settings-page">
      <div className="sp-top">
        <div className="sp-search">
          <Icon name="search" size={13} />
          <input
            className="input bare"
            placeholder="Search settings"
            aria-label="Search settings"
            value={query}
            autoFocus
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && query && (e.stopPropagation(), setQuery(''))}
          />
          {query && (
            <button type="button" className="sp-clear" aria-label="Clear search" onClick={() => setQuery('')}>
              <Icon name="close" size={11} />
            </button>
          )}
        </div>
      </div>
      <div className="sp-main">
        <nav className="sp-nav" aria-label="Settings sections">
          {SECTIONS.map(([id, title, icon]) => {
            const has = visible.some((v) => v.id === id);
            return (
              <button key={id} type="button" className={cx(current === id && has && 'on', !has && 'dim')} disabled={!has} onClick={() => jump(id)}>
                <Icon name={icon} size={14} />
                {title}
              </button>
            );
          })}
          <div className="sp-nav-foot">
            <button type="button" className={cx('btn small', confirmReset && 'danger')} disabled={!anyModified && !confirmReset} onClick={resetAll}>
              {confirmReset ? 'Click again to restore' : 'Restore defaults'}
            </button>
          </div>
        </nav>
        <div className="sp-body" ref={body} onScroll={onScroll}>
          {!visible.length && <div className="sp-empty muted">No settings match “{query}”.</div>}
          {visible.map((sec) => (
            <section key={sec.id} className="sp-section" data-id={sec.id} aria-labelledby={`sp-h-${sec.id}`}>
              <h2 id={`sp-h-${sec.id}`}>{sec.title}</h2>
              <div className={cx('sp-card', sec.id === 'keys' && 'keys')}>
                {sec.rows.map((r) => (
                  <div key={r.id} className={cx('sp-row', r.modified && 'modified', r.wide && 'wide', r.compact && 'compact')} data-setting={r.id}>
                    <div className="sp-label">
                      <span className="sp-title">
                        {r.label}
                        {r.modified && r.reset && (
                          <button type="button" className="sp-reset" title={r.resetTitle || 'Reset to default'} aria-label={`Reset ${r.label}`} onClick={r.reset}>
                            <Icon name="reset" size={11} />
                          </button>
                        )}
                      </span>
                      {r.desc && <span className="sp-desc">{r.desc}</span>}
                    </div>
                    <div className="sp-control">{r.control}</div>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}

/** The zoom level, shown for a moment after ⌘+ / ⌘− / ⌘0 in the app. */
export function ZoomHud() {
  const hud = useApp((s) => s.zoomHud);
  const [shown, setShown] = useState(null);
  useEffect(() => {
    if (!hud) return undefined;
    setShown(hud.level);
    const t = setTimeout(() => setShown(null), 1100);
    return () => clearTimeout(t);
  }, [hud]);
  if (shown == null) return null;
  return (
    <div className="zoom-hud" role="status" aria-live="polite">
      <Icon name="search" size={14} /> {pct(shown)}
    </div>
  );
}
