// The address of GitHub's bug form (.github/ISSUE_TEMPLATE/bug_report.yml) with the versions filled in. It ends up in a
// public issue, so everything in it is a name from the lists here or a number: anything else is left out, whatever the
// server says. The parameters are the ids of the form's fields: released apps keep sending them, so the ids stay.
import { AGENT_NAMES } from './lib.js';

const FORM = 'https://github.com/RazinAleksandr/real-app/issues/new?template=bug_report.yml';
const PLACES = { mac: 'Mac app', windows: 'Windows app', phone: 'phone browser', browser: 'browser', demo: 'the demo' };
const DISTROS = {
  ubuntu: 'Ubuntu', debian: 'Debian', fedora: 'Fedora', alpine: 'Alpine Linux', arch: 'Arch Linux', rhel: 'Red Hat Enterprise Linux',
  centos: 'CentOS', rocky: 'Rocky Linux', almalinux: 'AlmaLinux', amzn: 'Amazon Linux', nixos: 'NixOS', linuxmint: 'Linux Mint',
  pop: 'Pop!_OS', manjaro: 'Manjaro', 'opensuse-leap': 'openSUSE Leap', 'opensuse-tumbleweed': 'openSUSE Tumbleweed',
};
const ARCHS = ['arm64', 'x64'];

const pick = (table, key) => (Object.hasOwn(table, String(key)) ? table[key] : null);
const numbers = (v) => (/^\d{1,8}(\.\d{1,8}){0,3}$/.test(String(v)) ? String(v) : null);
const release = (v) => String(v).match(/^\d{1,5}\.\d{1,5}\.\d{1,5}(-(alpha|beta|rc)(\.?\d{1,3})?)?$/)?.[0] || null;

function systemText(s) {
  const version = numbers(s?.version);
  let name = null;
  if (s?.os === 'macos') name = ['macOS', version].filter(Boolean).join(' ');
  if (s?.os === 'windows') {
    const build = Number(version?.split('.')[2]);
    name = build ? `Windows ${build >= 22000 ? 11 : 10} (${version})` : 'Windows';
  }
  if (s?.os === 'linux') {
    const distro = pick(DISTROS, s.distro);
    name = distro ? [distro, version].filter(Boolean).join(' ') : 'Linux';
  }
  if (!name) return '';
  return [name, ARCHS.includes(s.arch) && s.arch].filter(Boolean).join(', ');
}

/** The line under Send Feedback, sent as it reads: "Real 0.12.0, macOS 15.6, arm64". */
export function feedbackAbout(about) {
  const version = release(about?.version);
  return [version && `Real ${version}`, systemText(about?.system)].filter(Boolean).join(', ');
}

/** about: GET /api/about, or what the page knows without it; place: a key of PLACES; server: Real runs on a server. */
export function reportUrl({ about, place, server = false } = {}) {
  const real = [release(about?.version), server && 'on a server', pick(PLACES, place)].filter(Boolean).join(', ');
  const agents = Object.entries(AGENT_NAMES).flatMap(([kind, name]) => {
    const a = Array.isArray(about?.agents) && about.agents.find((x) => x?.agent === kind);
    return a ? [[name, numbers(a.version)].filter(Boolean).join(' ')] : [];
  }).join(', ');
  const fields = { version: real, system: systemText(about?.system), agents };
  return FORM + Object.entries(fields).map(([id, text]) => (text ? `&${id}=${encodeURIComponent(text)}` : '')).join('');
}
