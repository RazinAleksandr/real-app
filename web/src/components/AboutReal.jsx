// About Real on the phone (the page the relay serves, and Real for Android), as on the iPhone (ios/Real/AboutView.swift,
// Consent.swift): the version, what is sent to AI services and the permission for it, the privacy policy, support. And
// the question before anything of the user's goes to an AI service (consent.js).
import { useEffect, useRef } from 'react';
import Icon from '../icons.jsx';
import { useApp, setState, getState, confirmDialog, forgetRelayMac } from '../state.js';
import { useConsent, consentApplies, answerConsent, setConsent } from '../consent.js';
import { useFocusReturn } from '../focus.js';
import { IN_DEMO } from '../lib.js';
import { showTour, showChecklist } from '../tour.js';
import { FEEDBACK_LABEL, canSendFeedback, openFeedback } from '../feedback.js';
import { version } from '../../package.json';

const SITE = 'https://real-agents.dev/';
const PRIVACY = `${SITE}privacy/`;
const SOURCE = 'https://github.com/RazinAleksandr/real-app';

export const openAboutReal = () => setState({ aboutReal: 'about' });
const close = () => setState({ aboutReal: null });

// What is sent and who gets it. Keep it in step with ios/Real/Consent.swift and the privacy page (site/src/pages/); a
// change here raises CONSENT_VERSION, so everyone is asked again.
const SERVICES = [
  ['Claude Code', 'Anthropic, or the provider set on that account'],
  ['Codex', 'OpenAI'],
  ['Antigravity', 'Google'],
  ['Qwen Code', 'the provider set in it'],
  ['Kimi Code', 'Moonshot AI, or the provider set in it'],
  ['OpenCode', 'the provider set in it, or its own free models without one'],
  ['Orbit', 'OpenAI through Codex’s sign-in, or the provider set in it'],
];
function ConsentText() {
  return (
    <div className="m-consent-text">
      <h3>What is sent</h3>
      <p>What you write, pick or record here: messages, answers and terminal input, photos and files, AJournal notes and voice recordings, and names you give to chats, projects and Spaces.</p>
      <h3>Where it goes</h3>
      <p>It goes end-to-end encrypted to your own computer; Real has no servers that can read it. There, the agent you chose sends it to its AI service under your account:</p>
      <ul>
        {SERVICES.map(([agent, service]) => (
          <li key={agent}>
            <b>{agent}</b>: {service}
          </li>
        ))}
      </ul>
      <h3>AJournal and Proactive</h3>
      <p>Real on your computer uses your Claude Code or Codex account to file notes and to turn recordings into text. Where you turn on Proactive, it also reads recent chats and notes.</p>
    </div>
  );
}

const Out = ({ href, children }) => (
  <a href={href} target="_blank" rel="noopener noreferrer">
    {children}
  </a>
);

// The question. Only its two buttons (and Back, which is Not Now) close it, so the answer is always a choice.
export function ConsentSheet() {
  const { asking } = useConsent();
  return asking ? <Question /> : null;
}
function Question() {
  const box = useRef(null);
  useFocusReturn(box);
  useEffect(() => box.current.focus(), []); // the keyboard goes down
  const onKey = (e) => {
    e.stopPropagation();
    if (e.key !== 'Escape') return;
    e.preventDefault();
    answerConsent(false);
  };
  return (
    <div className="m-switcher m-create m-page m-consent" ref={box} tabIndex={-1} role="alertdialog" aria-modal="true" aria-labelledby="consent-title" onKeyDown={onKey}>
      <div className="m-create-body">
        <h2 id="consent-title">Send to AI Services?</h2>
        <ConsentText />
      </div>
      <div className="m-consent-foot">
        <button type="button" className="m-big primary" onClick={() => answerConsent(true)}>
          Allow
        </button>
        <button type="button" className="m-big" onClick={() => answerConsent(false)} data-back>
          Not Now
        </button>
        <p>
          You can change this in About Real → AI Services. <Out href={PRIVACY}>Privacy Policy</Out>
        </p>
      </div>
    </div>
  );
}

function Top({ title, back, backLabel }) {
  return (
    <header className="m-create-top">
      <button type="button" className="m-switcher-cancel" onClick={back} data-back>
        {backLabel}
      </button>
      <div className="m-create-title">{title}</div>
      <span className="m-create-gap" />
    </header>
  );
}

function Row({ icon, label, value, href, onClick }) {
  const inner = (
    <>
      <Icon name={icon} size={18} />
      <span>{label}</span>
      {value && <span className="m-about-value">{value}</span>}
      <Icon name="chevronRight" size={13} className="m-chev" />
    </>
  );
  return href ? (
    <a className="m-about-row" href={href} target="_blank" rel="noopener noreferrer">
      {inner}
    </a>
  ) : (
    <button type="button" className="m-about-row" onClick={onClick}>
      {inner}
    </button>
  );
}

export function AboutReal() {
  const page = useApp((s) => s.aboutReal);
  return page ? <Pages page={page} /> : null;
}
function Pages({ page }) {
  const box = useRef(null);
  useFocusReturn(box);
  useEffect(() => box.current.focus(), [page]);
  const mac = useApp((s) => s.relay?.mac);
  const macVersion = useApp((s) => s.version);
  const ready = useApp((s) => s.boot === 'ready');
  const { allowed } = useConsent();
  const back = page === 'ai' ? openAboutReal : close;
  const onKey = (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    back();
  };
  const other = async () => {
    if (await confirmDialog({ title: 'Pair with another Mac?', body: `This phone forgets ${mac || 'this Mac'} and shows the pairing screen. Nothing on the Mac changes.`, ok: 'Forget This Mac' })) {
      close();
      forgetRelayMac();
    }
  };
  return (
    <div className="m-switcher m-create m-page m-about" ref={box} tabIndex={-1} role="dialog" aria-label={page === 'ai' ? 'AI Services' : 'About Real'} onKeyDown={onKey}>
      {page === 'ai' ? (
        <>
          <Top title="AI Services" back={back} backLabel="About" />
          <div className="m-create-body">
            <div className="m-card">
              <label className="m-about-row">
                <span>Send to AI Services</span>
                <input type="checkbox" role="switch" className="m-switch" checked={allowed} onChange={(e) => setConsent(e.target.checked)} />
              </label>
            </div>
            <p className="m-create-hint">{allowed ? 'Turn it off and nothing more is sent. You can still read everything.' : 'Nothing is sent until you allow it. You can still read everything.'}</p>
            <div className="m-card m-about-pad">
              <ConsentText />
              <Out href={PRIVACY}>Privacy Policy</Out>
            </div>
          </div>
        </>
      ) : (
        <>
          <Top title="About" back={back} backLabel="Done" />
          <div className="m-create-body">
            <div className="m-about-head">
              <img src="./icon.svg" alt="" width="72" height="72" />
              <h2>Real</h2>
              <p>Version {version}{ready && mac && macVersion && macVersion !== version ? ` · ${mac} has ${macVersion}` : ''}</p>
              <p>Your Mac’s Spaces, chats and AJournal on your phone. It works with Real on your Mac, through an end-to-end encrypted relay. No account and no analytics.</p>
            </div>
            {ready && getState().isMobile && (
              <div className="m-card">
                <Row icon="sparkle" label="Take the Tour" onClick={() => (close(), setState({ mobile: { ...getState().mobile, screen: 'home' } }), showTour())} />
                <Row icon="check" label="Show Checklist" onClick={() => (close(), showChecklist())} />
              </div>
            )}
            <div className="m-card">
              {consentApplies() && <Row icon="sparkle" label="AI Services" value={allowed ? 'Allowed' : 'Not Allowed'} onClick={() => setState({ aboutReal: 'ai' })} />}
              <Row icon="info" label="Privacy Policy" href={PRIVACY} />
              {ready && canSendFeedback() && <Row icon="chat" label={FEEDBACK_LABEL} onClick={openFeedback} />}
              <Row icon="info" label="Support" href={`${SITE}support/`} />
              <Row icon="desktop" label="Real for Mac" href={SITE} />
              <Row icon="file" label="Source Code · MIT License" href={SOURCE} />
            </div>
            {ready && !IN_DEMO && (
              <div className="m-card">
                <Row icon="remote" label="Pair with Another Mac…" onClick={other} />
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
