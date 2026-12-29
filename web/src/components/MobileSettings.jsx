// Settings on the phone page (and so in Real for Android): the gear at the top right of Home, with the iPhone app's
// groups in its order (ios/Real/SettingsView.swift; keep the two in step). App Icon is only the iPhone's: a page cannot
// change the icon Android shows.
import { useEffect, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import { useApp, getState, setState, setTheme, setChatMode, confirmDialog, forgetRelayMac, toast, errorToast } from '../state.js';
import { api, RELAY_MODE } from '../api.js';
import { leaveDemo } from '../app.js';
import { useConsent, consentApplies } from '../consent.js';
import { useFocusReturn } from '../focus.js';
import { IN_DEMO, cx } from '../lib.js';
import { pushStatus, enablePush, disablePush, renewPush } from '../push.js';
import { openAboutReal, openAIServices, Row, Top, PRIVACY, SUPPORT } from './AboutReal.jsx';

export const openMobileSettings = () => setState({ mobile: { ...getState().mobile, settings: true } });
const close = () => setState({ mobile: { ...getState().mobile, settings: false } });

export function MobileSettings() {
  return useApp((s) => s.isMobile && !!s.mobile.settings) ? <Settings /> : null;
}

function Pick({ icon, label, value, options, onChange }) {
  return (
    <label className="m-about-row">
      <Icon name={icon} size={18} />
      <span>{label}</span>
      <select className="m-set-pick" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([id, title]) => (
          <option key={id} value={id}>
            {title}
          </option>
        ))}
      </select>
      <Icon name="sort" size={13} className="m-set-updown" />
    </label>
  );
}

function Settings() {
  const box = useRef(null);
  useFocusReturn(box);
  useEffect(() => box.current.focus(), []);
  const theme = useApp((s) => s.theme);
  const mode = useApp((s) => s.chatMode);
  const relay = useApp((s) => s.relay);
  const { allowed } = useConsent();
  const mac = (RELAY_MODE && relay?.mac) || 'your Mac';
  const onKey = (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    close();
  };
  const other = async () => {
    if (await confirmDialog({ title: 'Pair with another Mac?', body: `This phone forgets ${mac} and shows the pairing screen. Nothing on the Mac changes.`, ok: 'Forget This Mac' })) {
      close();
      forgetRelayMac();
    }
  };
  return (
    <div className="m-switcher m-create m-page m-about m-settings" ref={box} tabIndex={-1} role="dialog" aria-label="Settings" onKeyDown={onKey}>
      <Top title="Settings" back={close} backLabel="Done" />
      <div className="m-create-body">
        <h3 className="m-section">Appearance</h3>
        <div className="m-card">
          <Pick icon="theme" label="Theme" value={theme} options={[['system', 'System'], ['light', 'Light'], ['dark', 'Dark']]} onChange={setTheme} />
        </div>
        <h3 className="m-section">Chats</h3>
        <div className="m-card">
          <Pick icon="chat" label="Open Chats In" value={mode} options={[['terminal', 'Terminal'], ['chat', 'Chat']]} onChange={setChatMode} />
        </div>
        <p className="m-create-hint">The switch at the top of a chat changes it too.</p>
        {!IN_DEMO && (
          <div className="m-card">
            <MobileNotify />
          </div>
        )}
        {(RELAY_MODE || IN_DEMO) && (
          <>
            <h3 className="m-section">Computers</h3>
            <div className="m-card">
              <div className="m-about-row">
                <Icon name="desktop" size={18} />
                <span>{mac}</span>
                <span className="m-about-value">{IN_DEMO ? 'Demo' : relay?.state === 'ready' ? 'Online' : 'Offline'}</span>
              </div>
              {IN_DEMO ? <Row icon="close" label="Leave the Demo" onClick={() => leaveDemo()} /> : <Row icon="remote" label="Pair with Another Mac…" onClick={other} />}
            </div>
          </>
        )}
        <h3 className="m-section">Privacy</h3>
        <div className="m-card">
          {RELAY_MODE && consentApplies() && <Row icon="sparkle" label="AI Services" value={allowed ? 'Allowed' : 'Not Allowed'} onClick={openAIServices} />}
          <Row icon="lock" label="Privacy Policy" href={PRIVACY} />
        </div>
        <div className="m-card">
          <Row icon="help" label="Support" href={SUPPORT} />
          {RELAY_MODE && <Row icon="info" label="About Real" onClick={openAboutReal} />}
        </div>
      </div>
    </div>
  );
}

// Push notifications for this phone (push.js): what is missing, or the switch and a test.
const NOTIFY = {
  unsupported: ['Unavailable', 'Needs HTTPS: open the Tailscale https address from the Remote panel on the Mac.'],
  browser: ['Unavailable', 'This browser cannot receive push notifications.'],
  install: ['Not installed', 'Share → Add to Home Screen, then open Real from the icon.'],
  denied: ['Blocked', 'Notifications are blocked for Real. Allow them in Settings → Notifications → Real, then come back.'],
  off: ['Off', 'Get a notification when an agent needs input or finishes.'],
  on: ['On', 'This device gets a notification when an agent needs input or finishes.'],
};
const NOTIFY_ANDROID = {
  denied: ['Blocked', 'Notifications are blocked for Real. Touch and hold Real’s icon, open App info → Notifications and allow them, then come back.'],
};

function MobileNotify() {
  const [st, setSt] = useState(null);
  const [key, setKey] = useState(null);
  const [busy, setBusy] = useState(false);
  const reload = () => pushStatus().then(setSt, () => setSt({ state: 'unsupported', reason: 'browser' }));
  useEffect(() => {
    renewPush().catch(() => {}).then(reload);
    // permission changed in Settings while Real was in the background
    const onShow = () => document.visibilityState === 'visible' && reload();
    document.addEventListener('visibilitychange', onShow);
    return () => document.removeEventListener('visibilitychange', onShow);
  }, []);
  // the VAPID key is fetched before the tap, so Turn on goes straight to the permission prompt
  useEffect(() => {
    if (st?.state === 'off' && !key) api.push().then((r) => setKey(r.publicKey), () => {});
  }, [st?.state]);
  const run = async (fn) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      errorToast(e, 'Notifications');
    }
    setBusy(false);
    reload();
  };
  const test = async () => {
    const r = await api.pushTest(st.sub.endpoint);
    if (r?.sent) toast({ kind: 'success', title: 'Test notification sent' });
    else toast({ kind: 'error', title: 'Test notification failed', body: 'Turn notifications off and on again.' });
  };
  if (!st) return null;
  const k = st.state === 'unsupported' && st.reason === 'browser' ? 'browser' : st.state;
  const [tag, text] = (/Android/.test(navigator.userAgent) && NOTIFY_ANDROID[k]) || NOTIFY[k];
  return (
    <div className="m-notify" data-state={st.state}>
      <div className="m-notify-line">
        <Icon name="bell" size={18} />
        <span className="m-notify-title">Notifications</span>
        <span className={cx('tag', st.state === 'on' ? 'tag-done' : st.state !== 'off' && 'tag-warn')}>{tag}</span>
      </div>
      <div className="m-notify-text">{text}</div>
      {st.state === 'off' && (
        <div className="m-notify-actions">
          <button type="button" className="btn primary" disabled={busy} onClick={() => run(() => enablePush(key))}>
            Turn on
          </button>
        </div>
      )}
      {st.state === 'on' && (
        <div className="m-notify-actions">
          <button type="button" className="btn" disabled={busy} onClick={() => run(test)}>
            Send test
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => run(disablePush)}>
            Turn off
          </button>
        </div>
      )}
    </div>
  );
}
