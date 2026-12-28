// Chats shown to other people, and theirs here (server lib/people.js, lib/chat-share.js): what the pages know of them and
// what they can do. Nothing of it exists while the server has it off (hostCaps.people).
import { RELAY_MODE, request } from './api.js';
import { hostCaps } from './lib.js';
import { closeTab, errorToast, setOnSharing, getState, openQuickPick, openTab, setState, toast, visibleSpaces } from './state.js';

export const sharingOn = () => !!hostCaps.people;
const at = (id) => `/api/agents/${encodeURIComponent(id)}/share`;
const view = (id) => `/api/shared/${encodeURIComponent(id)}`;

export const shareApi = {
  people: () => request('GET', '/api/people'),
  invite: (name) => request('POST', '/api/people/invite', name ? { name } : {}),
  look: (link) => request('POST', '/api/people/look', { link }),
  join: (link, name) => request('POST', '/api/people/join', { link, name }),
  cancel: (person) => request('DELETE', `/api/people/${encodeURIComponent(person)}`),
  shares: () => request('GET', '/api/chat-shares'),
  shared: () => request('GET', '/api/shared'),
  of: (chat) => request('GET', at(chat)),
  keys: (chat, hide) => request('POST', `${at(chat)}/keys`, { hide }),
  share: (chat, body) => request('POST', at(chat), body),
  hide: (chat, text) => request('POST', `${at(chat)}/hide`, { text }),
  remove: (chat, person) => request('DELETE', `${at(chat)}/${encodeURIComponent(person)}`),
  stop: (chat) => request('DELETE', at(chat)),
  allowed: (space) => request('GET', `/api/share-policy/${encodeURIComponent(space)}`),
  allow: (space, allowed) => request('PUT', `/api/share-policy/${encodeURIComponent(space)}`, { allowed }),
  messages: (id, { feed, rev, older } = {}) => request('GET', `${view(id)}/messages?feed=${encodeURIComponent(feed || '')}&rev=${rev || 0}${older ? '&older=1' : ''}`),
  leave: (id) => request('POST', `${view(id)}/leave`, {}),
  patch: (id, body) => request('PATCH', view(id), body),
};

// Everything at once: it is little, and one event says that some of it changed.
let loads = 0;
let known = null; // the shared chats this page has seen: a new one is told once
export async function loadSharing() {
  if (!sharingOn()) return;
  const n = ++loads;
  try {
    const [people, shares, shared] = await Promise.all([shareApi.people(), shareApi.shares(), shareApi.shared()]);
    if (n !== loads) return;
    const fresh = known ? shared.filter((v) => !known.has(v.id)) : [];
    known = new Set(shared.map((v) => v.id));
    setState({ people: people.people, myName: people.name, shares, sharedChats: shared });
    for (const v of fresh) (joining ? joining.push(v) : tell(v));
    place(shared);
  } catch {} // the next event or start asks again
}
const tell = (v) => !v.muted && toast({ title: `${v.owner} shares a chat with you`, body: v.title, timeout: 8000, onClick: () => openShared(v.id) });
let joining = null; // the chats that came while Join waits for its answer: the one it is for opens, and is not told too
setOnSharing(loadSharing);

// A new one goes to the Space on screen; from there it can be moved. A Space that is gone: the same again.
function place(shared) {
  const s = getState();
  const spaces = visibleSpaces(s).filter((x) => !x.virtual);
  const here = spaces.find((x) => x.id === s.selectedSpaceId) || spaces[0];
  if (!here) return;
  for (const v of shared) if (!spaces.some((x) => x.id === v.spaceId)) shareApi.patch(v.id, { spaceId: here.id }).catch(() => {});
}

export const sharedOf = (id, s = getState()) => s.sharedChats.find((v) => v.id === id) || null;
export const sharedIn = (spaceId, s = getState()) => s.sharedChats.filter((v) => v.spaceId === spaceId);
export const shareOf = (chat, s = getState()) => s.shares.find((x) => x.chat === chat) || null;

export function openShared(id) {
  const s = getState();
  if (s.isMobile) {
    const m = s.mobile;
    if (m.screen === 'shared') return setState({ mobile: { ...m, sharedId: id } });
    return setState({ mobile: { ...m, screen: 'shared', sharedId: id, back: { screen: m.screen, spaceId: m.spaceId, projectId: m.projectId } } });
  }
  openTab(`shared:${id}`);
}

export const openShareDialog = (chat) => setState({ peopleDialog: { chat }, contextMenu: null });
export const closeShareDialog = () => getState().peopleDialog && setState({ peopleDialog: null });
export const openJoinDialog = (link = '') => !RELAY_MODE && setState({ joinDialog: { link, nonce: Date.now() }, contextMenu: null, palette: null });
export const closeJoinDialog = () => getState().joinDialog && setState({ joinDialog: null });
export async function joinWith(link, name) {
  joining = [];
  let p = null;
  try {
    p = await shareApi.join(link, name);
    await loadSharing();
    // A chat may come a moment after the answer: its person is new here, so it can only be the one.
    for (let n = 0; n < 20 && !getState().sharedChats.some((v) => v.person === p.id); n++) {
      await new Promise((r) => setTimeout(r, 150));
      await loadSharing();
    }
  } finally {
    const came = joining;
    joining = null;
    const mine = p && getState().sharedChats.find((v) => v.person === p.id);
    if (mine) openShared(mine.id);
    came.filter((v) => v.id !== mine?.id).forEach(tell);
  }
}

export function sharedMenuItems(v, { open = true } = {}) {
  return [
    open && { label: 'Open', run: () => openShared(v.id) },
    { label: 'Move to Space…', run: () => pickSpaceFor(v) },
    { label: v.muted ? 'Unmute' : 'Mute', run: () => change(shareApi.patch(v.id, { muted: !v.muted })) },
    { separator: true },
    { label: 'Leave Chat', run: () => leave(v) },
  ].filter(Boolean);
}
const change = (p) => p.then(loadSharing, (e) => errorToast(e));
async function leave(v) {
  try {
    await shareApi.leave(v.id);
    leaveScreen(v.id);
    await loadSharing();
  } catch (e) {
    errorToast(e, 'Could not leave the chat');
  }
}
export function leaveScreen(id) {
  const s = getState();
  if (s.isMobile) return s.mobile.sharedId === id && s.mobile.screen === 'shared' && backFromShared();
  s.groups.forEach((g, gi) => g.tabs.includes(`shared:${id}`) && closeTab(gi, `shared:${id}`));
}
export function backFromShared() {
  const m = getState().mobile;
  setState({ mobile: { ...m, screen: 'home', spaceId: null, projectId: null, ...m.back, sharedId: null, back: null } });
}
function pickSpaceFor(v) {
  openQuickPick({
    title: 'Move to Space', placeholder: `Where ${v.title} is listed here`,
    items: visibleSpaces(getState()).filter((s) => !s.virtual).map((s) => ({ id: s.id, label: s.title, current: s.id === v.spaceId })),
    onPick: (item) => change(shareApi.patch(v.id, { spaceId: item.id })),
  });
}

// Space menu: closed to sharing or not. Changed on this computer only.
export function sharingMenuItem(space) {
  if (!sharingOn() || space.virtual || space.machine) return null;
  return {
    label: 'Sharing…', hint: 'Whether chats of this Space can be shared with people.',
    run: async () => {
      try {
        const { allowed } = await shareApi.allowed(space.id);
        openQuickPick({
          title: `Sharing in ${space.title}`, placeholder: 'Can its chats be shared with people?',
          items: [
            { id: true, label: 'Allowed', detail: 'each chat only with the people you choose', current: allowed },
            { id: false, label: 'Not allowed', detail: 'chats shared now stop at once', current: !allowed },
          ],
          onPick: (item) => shareApi.allow(space.id, item.id).then(loadSharing, (e) => errorToast(e, 'Could not change it')),
        });
      } catch (e) {
        errorToast(e);
      }
    },
  };
}
