#!/usr/bin/env node
// Shared lists with no network (lib/shared-list.js, lib/list-crypto.js): people's copies and a relay in memory that can
// do what a dishonest one could. The real relay and two servers: test/lists-relay.mjs. Run: node test/lists.mjs
import { SharedList, LIMITS, digest, eventBody } from '../lib/shared-list.js';
import { decodeInvite, newKey, open, sign, unwrapKey, wrapKey } from '../lib/list-crypto.js';
import { nodePrims } from '../lib/noise-node.js';

const results = [];
function check(name, ok, evidence = '') {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${evidence !== '' ? `  — ${evidence}` : ''}`);
}
const throws = (f, code) => {
  try {
    f();
  } catch (e) {
    return e.code === code;
  }
  return false;
};
let clock = Date.UTC(2026, 11, 28, 9);
const now = () => (clock += 1000);
const DAY = 864e5;

// The relay: the list's events. sync(copy) gives a copy the events after its own; push(copy) takes its next one.
class Relay {
  constructor(first) {
    this.log = [first];
  }
  snap() {
    return this.log.findLastIndex((r) => eventBody(r).k === 'snap');
  }
  sync(c, upTo = this.log.length) {
    let i = c.s.head.q ? c.s.head.q : this.snap();
    for (; i < upTo; i++) if (!c.apply(this.log[i])) return false;
    return true;
  }
  add(c, out) {
    const e = eventBody(out.raw);
    if (e.q !== this.log.length + 1) return false;
    this.log.push(out.raw);
    return c.apply(out.raw);
  }
  push(c) {
    for (let n = 0; n < 50; n++) {
      if (!this.sync(c)) return false;
      const out = c.next();
      if (!out) return true;
      this.add(c, out);
    }
    return false;
  }
}
const open2 = () => {
  const { list: ana, raw } = SharedList.create({ title: 'Launch', name: 'Ana', relay: 'https://relay.example' }, now);
  ana.apply(raw);
  return { ana, relay: new Relay(raw) };
};
function invite(relay, owner) {
  const seed = newKey();
  relay.sync(owner);
  relay.add(owner, owner.ownerEvent({ invite: seed }));
  return owner.inviteLink(seed);
}
function join(relay, link, name) {
  const c = SharedList.fromInvite(link, name, now);
  relay.push(c);
  return c;
}
const copy = (c) => new SharedList(structuredClone(c.s), now);
const titles = (c) => c.items().map((i) => i.title).sort().join(',');
// Three people in one list, the owner's computer having taken them in.
function three() {
  const { ana, relay } = open2();
  const ben = join(relay, invite(relay, ana), 'Ben');
  const cho = join(relay, invite(relay, ana), 'Cho');
  relay.sync(ana);
  relay.add(ana, ana.ownerEvent({ tidy: true }));
  for (const c of [ana, ben, cho]) relay.sync(c);
  return { ana, ben, cho, relay, all: [ana, ben, cho] };
}

// ---- keys
{
  const priv = nodePrims.randomPriv();
  const b64 = (b) => Buffer.from(b).toString('base64url');
  const [dh, pub, key] = [b64(priv), b64(nodePrims.pub(priv)), newKey()];
  const w = wrapKey('L', 3, 'P', pub, key);
  check('a list key opens for its person, list and epoch only', unwrapKey('L', 3, 'P', dh, w) === key && unwrapKey('L', 4, 'P', dh, w) === null && unwrapKey('M', 3, 'P', dh, w) === null && unwrapKey('L', 3, 'P', newKey(), w) === null);
  const { ana } = open2();
  const rec = sign('op', 'L', ana.s.me.sign, { a: 1 });
  check('a signature is good for its kind, list and exact words', open('op', 'L', ana.s.me.signPub, rec)?.a === 1 && !open('event', 'L', ana.s.me.signPub, rec) && !open('op', 'M', ana.s.me.signPub, rec) && !open('op', 'L', ana.s.me.signPub, { ...rec, b: '{"a":2}' }));
  check('a link that is cut or changed is not a link', !decodeInvite('https://relay.example/#list=v1.abc') && !decodeInvite('hello') && throws(() => SharedList.fromInvite('x', 'B'), 'bad_link'));
}

// ---- two copies
{
  const { ana, ben, cho, relay, all } = three();
  check('three people are in; the invitations are gone and the key is new', ana.people().length === 3 && !ana.roster.invites.length && ben.s.epoch === ana.s.epoch && ana.s.epoch > 1 && ben.s.key === ana.s.key && cho.s.key === ana.s.key, `epoch ${ana.s.epoch}`);
  const a = ana.edit(null, { title: 'Load test' });
  relay.push(ana);
  for (const c of all) relay.sync(c);
  // both without a network, then in either order
  ana.edit(a, { who: ben.s.me.id });
  ana.edit(null, { title: 'From Ana' });
  ben.edit(a, { done: true });
  ben.edit(null, { title: 'From Ben' });
  check('without a network each sees their own changes at once, marked as waiting', titles(ben) === 'From Ben,Load test' && ben.items().every((i) => i.waiting));
  relay.push(ben);
  relay.push(ana);
  for (const c of all) relay.sync(c);
  const it = cho.items().find((i) => i.id === a);
  check('changes made offline by both arrive; different fields of one item both stay', new Set(all.map((c) => digest(c.s))).size === 1 && it.done && it.who === ben.s.me.id && titles(cho) === 'From Ana,From Ben,Load test' && !ana.s.pending.length);

  ana.edit(a, { text: 'Ana wrote this' });
  ben.edit(a, { text: 'Ben wrote this, later' });
  relay.push(ben); // the later one arrives first
  relay.push(ana);
  for (const c of all) relay.sync(c);
  const t = all.map((c) => c.items().find((i) => i.id === a));
  check('one text by two people: the later one shows on every copy, the other is kept with its author', t.every((i) => i.text === 'Ben wrote this, later' && i.versions?.text.length === 1 && i.versions.text[0].value === 'Ana wrote this' && i.versions.text[0].by.name === 'Ana'));
  cho.edit(a, { text: 'Both' }, { resolve: true });
  relay.push(cho);
  for (const c of all) relay.sync(c);
  check('choosing one text drops the other everywhere', all.every((c) => c.items().find((i) => i.id === a).text === 'Both' && !c.items().find((i) => i.id === a).versions));
  ben.edit(a, { done: false }, { agent: 'atlas-evals' });
  relay.push(ben);
  relay.sync(ana);
  const by = ana.items().find((i) => i.id === a);
  check('who added an item stays when others change it; an agent is named', by.addedBy.name === 'Ana' && by.changedBy.done.name === 'Ben' && by.changedBy.done.agent === 'atlas-evals');

  // sent, taken, and the answer lost: the copy sends the same change again
  cho.edit(null, { title: 'Once' });
  const before = copy(cho);
  relay.push(cho);
  relay.push(before);
  relay.sync(ana);
  check('an answer lost on the way: the change is there once', ana.items().filter((i) => i.title === 'Once').length === 1 && !before.s.pending.length);

  // a snapshot, and someone who was away for all of it
  const away = copy(ben);
  for (let i = 0; i < 210; i++) {
    ana.edit(a, { text: `v${i}` });
    relay.push(ana);
  }
  const snaps = relay.log.filter((r) => eventBody(r).k === 'snap').length;
  const late = copy(away);
  late.edit(a, { due: 5 });
  const from = relay.snap();
  late.apply(relay.log[from]);
  relay.push(late);
  relay.sync(ana);
  relay.sync(ben);
  check('after 200 changes a snapshot is written; who was away starts from it and keeps their own change', snaps >= 4 && !late.s.alarm && digest(late.s) === digest(ana.s) && digest(ben.s) === digest(ana.s) && late.items().find((i) => i.id === a).due === 5, `${relay.log.length} events, snapshot at ${from + 1}`);

  check('limits: 5 people with invitations, long words, wrong values', throws(() => { for (let i = 0; i < 9; i++) invite(relay, ana); }, 'list_people') && throws(() => ana.edit(null, { title: 'x'.repeat(LIMITS.title + 1) }), 'bad_item') && throws(() => ana.edit(a, { done: 'yes' }), 'bad_item') && throws(() => ana.edit(a, { path: '/x' }), 'bad_item'));
}

// ---- a clock that is wrong
{
  const { ana, ben, relay } = three();
  const fast = new SharedList(ben.s, () => clock + 40 * DAY);
  const id = fast.edit(null, { title: 'From the future' });
  relay.push(fast);
  relay.sync(ana);
  ana.edit(id, { title: 'Changed after' });
  relay.push(ana);
  relay.sync(fast);
  check('a fast clock does not beat a later change', fast.items()[0].title === 'Changed after' && ana.items()[0].title === 'Changed after');
}

// ---- invitations
{
  const { ana, relay } = open2();
  const link = invite(relay, ana);
  const ben = join(relay, link, 'Ben');
  const second = SharedList.fromInvite(link, 'Eve', now);
  relay.sync(second);
  const out = second.next();
  relay.log.push(out.raw); // the relay is on Eve's side
  second.apply(out.raw);
  relay.sync(ana);
  relay.sync(ben);
  check('a link works once: a second person is not taken in, even when the relay lets them', ana.people().map((p) => p.name).join() === 'Ana,Ben' && ben.people().length === 2 && ana.s.skipped === 1);
  relay.add(ana, ana.ownerEvent({ tidy: true }));
  relay.sync(ben);
  const third = SharedList.fromInvite(link, 'Eve', now);
  check('and once Ana’s Real has taken Ben in, the link opens nothing new', !relay.sync(third) && !third.s.key && ben.s.epoch === ana.s.epoch && third.s.alarm.kind === 'bad_snapshot');

  const old = invite(relay, ana);
  const { exp } = ana.roster.invites[0];
  clock = exp + DAY;
  const late = SharedList.fromInvite(old, 'Dan', now);
  ana.edit(null, { title: 'After it ran out' });
  relay.push(ana);
  relay.sync(late);
  const j = late.next();
  relay.log.push(j.raw);
  late.apply(j.raw);
  relay.sync(ana);
  relay.sync(ben);
  check('a link that ran out: not taken in either', ana.people().length === 2 && ben.people().length === 2 && late.s.invite);
  relay.add(ana, ana.ownerEvent({ tidy: true }));
  check('and the key is changed then', ana.s.epoch > late.s.epoch && !ana.roster.invites.length);

  const l3 = invite(relay, ana);
  const cut = new Relay(relay.log[0]);
  cut.log = relay.log.slice(0, -1);
  const dan = SharedList.fromInvite(l3, 'Dan', now);
  cut.sync(dan);
  check('a relay that gives the new person an older copy: they do not join it', dan.next() === null && !!dan.s.pin);
}

// ---- someone taken out
{
  const { ana, ben, cho, relay } = three();
  const gone = copy(cho);
  relay.add(ana, ana.ownerEvent({ remove: cho.s.me.id }));
  ana.edit(null, { title: 'Without Cho' });
  relay.push(ana);
  relay.sync(ben);
  // the relay gives Cho everything anyway
  relay.sync(cho);
  check('someone taken out reads nothing after that, even when the relay gives it to them', cho.s.state === 'removed' && !titles(cho).includes('Without') && ben.items().some((i) => i.title === 'Without Cho') && cho.s.key !== ana.s.key);
  check('and cannot change anything in their Real', throws(() => cho.edit(null, { title: 'x' }), 'list_closed'));
  // a changed Real that writes on top of the newest event with the old key
  Object.assign(gone.s, { head: ana.s.head, hashes: { ...ana.s.hashes } });
  gone.edit(null, { title: 'Cho was here' });
  relay.log.push(gone.event('edit', { ops: gone.s.pending, at: now() }));
  // and with the new epoch's number
  Object.assign(gone.s, { head: { q: relay.log.length, h: (relay.sync(ana), ana.s.head.h) }, epoch: ana.s.epoch });
  relay.log.push(gone.event('edit', { ops: gone.s.pending, at: now() }));
  relay.sync(ana);
  relay.sync(ben);
  ben.edit(null, { title: 'It goes on' });
  relay.push(ben);
  relay.sync(ana);
  check('what they still write is left out and counted, and the list goes on', !ana.s.alarm && ana.s.skipped === 2 && titles(ana) === 'It goes on,Without Cho' && digest(ana.s) === digest(ben.s));
}

// ---- a relay that lies
{
  const world = () => {
    const w = three();
    for (const t of ['one', 'two', 'three']) {
      w.ana.edit(null, { title: t });
      w.relay.push(w.ana);
    }
    return { ...w, at: w.ben.s.head.q };
  };
  const lie = (name, change, want) => {
    const w = world();
    const log = [...w.relay.log];
    change(log, w);
    const r = new Relay(log[0]);
    r.log = log;
    const was = titles(w.ben);
    r.sync(w.ben);
    check(`the relay ${name}: seen (${want})`, want === 'skipped' ? w.ben.s.skipped === 1 : w.ben.s.alarm?.kind === want, `${w.ben.s.alarm?.kind || `skipped ${w.ben.s.skipped}`}; ${was} → ${titles(w.ben)}`);
  };
  const put = (raw, f) => {
    const dot = raw.indexOf('.');
    const e = JSON.parse(raw.slice(dot + 1));
    f(e);
    return `${raw.slice(0, dot)}.${JSON.stringify(e)}`;
  };
  lie('swaps two events', (log, { at }) => log.splice(at, 2, log[at + 1], log[at]), 'gap');
  lie('swaps them and writes the numbers over', (log, { at }) => { const [x, y] = [log[at], log[at + 1]]; log[at] = put(y, (e) => (e.q -= 1)); log[at + 1] = put(x, (e) => (e.q += 1)); }, 'forked');
  lie('leaves one out', (log, { at }) => log.splice(at + 1, 1), 'gap');
  lie('changes a letter of one', (log, { at }) => (log[at] = put(log[at], (e) => (e.c = `A${e.c.slice(1)}`))), 'forked');
  lie('changes the newest one', (log) => (log[log.length - 1] = put(log.at(-1), (e) => (e.n = e.n.split('').reverse().join('')))), 'skipped');
  lie('sends something that is no event', (log, { at }) => (log[at] = 'x.y'), 'broken');
  {
    const w = world();
    w.relay.sync(w.ben);
    const good = w.ben.s.head;
    const other = copy(w.ben);
    other.edit(null, { title: 'other history' });
    w.relay.log[w.relay.log.length - 1] = w.relay.log.at(-2);
    check('the relay gives an event again: nothing changes', w.ben.apply(w.relay.log[w.at]) && w.ben.s.head === good);
    const w2 = world();
    w2.relay.sync(w2.ben);
    const alt = copy(w2.cho); // it has not seen one, two, three
    alt.edit(null, { title: 'instead' });
    check('the relay puts another event in the place of one we have: seen (forked)', !w2.ben.apply(alt.next().raw) && w2.ben.s.alarm.kind === 'forked' && !titles(w2.ben).includes('instead'));
  }
  {
    // two histories: Ben's own and, after a snapshot, another one
    const w = world();
    const half = new Relay(w.relay.log[0]);
    half.log = w.relay.log.slice(0, w.at);
    w.ben.edit(null, { title: 'only here' });
    half.push(w.ben);
    w.relay.sync(w.ana);
    w.relay.add(w.ana, { raw: w.ana.snap() });
    check('the relay shows two people two lists: seen at the next snapshot', !w.ben.apply(w.relay.log.at(-1)) && w.ben.s.alarm.kind === 'forked');
  }
  {
    const w = world();
    w.relay.sync(w.ben);
    clock += 3 * DAY;
    w.relay.add(w.ana, w.ana.seenEvent());
    check('the relay holds events back: Ana shows as quiet after two days; then they come', w.ben.status().people.find((p) => p.name === 'Ana').quiet && w.relay.sync(w.ben) && !w.ben.status().people.find((p) => p.name === 'Ana').quiet);
  }
}

// ---- a person who lies
{
  const { ana, ben, cho, relay } = three();
  ana.edit(null, { title: 'Pay the invoice' });
  relay.push(ana);
  relay.sync(cho);
  relay.sync(ben);
  // Ben puts words in Ana's mouth
  const op = JSON.parse(Object.values(ben.s.ops)[0].b);
  ben.s.pending.push(sign('op', ben.s.id, ben.s.me.sign, { ...op, i: newKey().slice(0, 22), c: now(), f: { title: 'Pay Ben' } }));
  relay.log.push(ben.next().raw);
  relay.sync(ana);
  check('a person cannot write in another’s name', titles(ana) === 'Pay the invoice' && ana.s.skipped === 1);
  relay.sync(cho);
  const liar = copy(cho);
  liar.s.heads = {};
  liar.s.ops = {};
  relay.log.push(liar.snap());
  relay.sync(ana);
  check('a snapshot that leaves things out changes no copy, and is written again', titles(ana) === 'Pay the invoice' && ana.s.needSnap);
  relay.push(ana);
  const fresh = SharedList.fromInvite(invite(relay, ana), 'Dan', now);
  relay.push(fresh);
  check('a new person gets the right one', titles(fresh) === 'Pay the invoice' && !fresh.s.invite);
  const eve = copy(fresh);
  const r = { ...eve.roster, v: 99, members: [...eve.roster.members, { id: newKey().slice(0, 22), sign: newKey(), dh: newKey(), name: 'Friend' }] };
  relay.log.push(eve.event('snap', eve.snapBody(sign('roster', eve.s.id, eve.s.me.sign, r), eve.s.joins, []), { ring: eve.s.ring }));
  relay.sync(ana);
  check('only the owner can let people in', ana.people().length === 4 && !ana.people().some((p) => p.name === 'Friend'));
}

// ---- a person and the relay together: the relay would refuse these, so they are put into its log here
{
  const { ana, ben, cho, relay } = three();
  ana.edit(null, { title: 'Pay the invoice' });
  relay.push(ana);
  relay.sync(ben);
  // Ben has the list's key, so only the signature tells his event from Ana's
  const e = eventBody(ben.event('close', { at: now() }, { as: { id: ana.s.me.id, sign: ben.s.me.sign } }));
  relay.log.push(ben.event('close', { at: now() }, { as: { id: ana.s.me.id, sign: ben.s.me.sign } }));
  relay.sync(cho);
  check('nobody can stop sharing in the owner’s name', e.a === ana.s.me.id && cho.s.state === 'open' && cho.s.skipped === 1);

  const link = invite(relay, ana);
  relay.sync(ben);
  const forger = copy(ben);
  const [oldId, rec] = Object.entries(forger.s.ops)[0];
  const op = JSON.parse(rec.b);
  forger.s.ops[oldId] = sign('op', forger.s.id, forger.s.me.sign, { ...op, f: { title: 'Pay Ben' } });
  relay.log.push(forger.snap());
  const dan = SharedList.fromInvite(link, 'Dan', now);
  relay.sync(dan);
  check('a new person does not take a snapshot with words put in another’s mouth', dan.s.alarm?.kind === 'bad_snapshot' && !dan.items().length);
}
{
  const { ana, relay } = open2();
  const ben = join(relay, invite(relay, ana), 'Ben');
  relay.sync(ana);
  relay.add(ana, ana.ownerEvent({ tidy: true }));
  relay.sync(ben);
  const dan = join(relay, invite(relay, ana), 'Dan');
  relay.sync(ben);
  relay.log.push(ben.event('snap', { ...ben.snapBody(ben.s.roster, [], []) }, { ring: ben.s.ring }));
  relay.sync(ana);
  relay.sync(dan);
  check('nobody can leave out someone who has just joined', ana.people().length === 3 && dan.people().length === 3 && !dan.s.alarm);
}

// ---- leaving, closing, and what is on the wire
{
  const { ana, ben, cho, relay } = three();
  relay.add(cho, cho.leaveEvent());
  relay.sync(ana);
  relay.add(ana, ana.ownerEvent({ tidy: true }));
  relay.sync(ben);
  check('someone leaves: out of the list, and a new key', cho.s.state === 'left' && ben.people().length === 2 && ben.s.key !== cho.s.key && !ben.s.alarm);
  const id = ben.edit(null, { title: 'SECRET-TITLE', text: 'SECRET-TEXT' });
  relay.push(ben);
  const wire = relay.log.join('\n');
  check('the events hold no words, names or titles', !/SECRET|Launch|Ana|Ben|Cho/.test(wire) && !Buffer.from(wire.replace(/[^\w-]/g, ''), 'base64url').includes('SECRET'), `${wire.length} characters`);
  ben.edit(id, { deleted: true });
  relay.push(ben);
  relay.sync(ana);
  check('a deleted item is gone', !ana.items().length);
  clock += 40 * DAY;
  ana.edit(null, { title: 'a month later' });
  relay.push(ana);
  relay.add(ana, { raw: ana.snap() });
  relay.sync(ben);
  check('and is forgotten a month later, by everyone alike', Object.keys(ana.s.heads).length === 1 && digest(ana.s) === digest(ben.s) && !ben.s.needSnap);
  relay.add(ana, ana.closeEvent());
  relay.sync(ben);
  check('the owner stops sharing: the others’ copy is closed', ben.s.state === 'closed' && throws(() => ben.edit(null, { title: 'x' }), 'list_closed'));
}

const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} passed`);
process.exit(ok === results.length ? 0 : 1);
