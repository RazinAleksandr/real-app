# Shared lists: keys and threats

A probe, not a feature yet: off unless `sharedLists: true` in `config.json`, no page shows it, and the relay people use
does not have it (`relay/wrangler.lists.jsonc` is for tests). Code: `server/lib/shared-list.js` (one person's copy),
`list-crypto.js` (keys), `lists.js` (files, connection, `/api/lists`), `relay/src/lists.js` (the relay).

## How it works

Everyone has a full copy on their computer (`ORBIT_HOME/lists/<id>.json`, mode 0600). The relay keeps the list's
events, sealed, so a change arrives when its author's computer is off. Events are one chain: each has the hash of the
one before. The relay takes an event only on top of the last one; whoever was second takes the first one's and tries
again. So every copy goes through the same events in the same order. A change is saved here first and sent when the
relay answers; sent twice, it counts once.

Changes merge by field: done, who, due, title, text. The later one wins (by a clock that never runs behind what it has
seen). A title or text two people wrote without seeing each other's keeps both: the later one shows, the other stays
beside it until someone chooses. After about 200 events one of the copies writes a snapshot and the relay drops what is older.

## Keys

Only what Real has already: Ed25519, SHA-256 and HKDF from `node:crypto`, ChaCha20-Poly1305 and Noise NK from `noise.js`.

| Key | Whose | For |
|---|---|---|
| signing (Ed25519) | each person, new for each list | every event and every change. The list's id is the hash of the owner's, so nobody else can pass for the owner |
| exchange (X25519) | each person, new for each list | receiving the list key (Noise NK, first message) |
| access secret | each person, new for each list | being let in by the relay, which keeps only its SHA-256 |
| list key | all in the list | the content of events. A new one when someone leaves, is taken out, or a link is used or runs out |
| link secret | whoever has the link | all three keys of a temporary place: it can read the list and add one person, once, within 7 days |

The people and the list key change only by the owner's signature. The link is `<relay>/#list=…`; a browser does not
send the part after `#`. It also says how far the list had come, so the relay cannot show a new person an older one.

## What it protects from

| Who | Cannot | Can |
|---|---|---|
| the relay, or whoever reads its storage | read titles, texts, names or who did what; change, reorder, drop from the middle or roll back events unseen: the copy stops with an alarm and keeps what it has | see the list's id, how many people, when they connect, their addresses, the sizes and number of events; hold events back or delete the list |
| someone taken out | read anything new, even with the relay's whole storage; write | keep what they have read |
| someone in the list | write in another's name, let people in, hide changes from those who follow the list | change or delete any item (it is signed) |
| someone who finds a used or old link | join; read what came after it was used or ran out | with the relay's help, read what was there while the link was good |
| a stranger | read or write; make lists without limit | use up the relay's limits for a while |

**Delay.** Held-back events cannot be told from a computer that is off. So each Real signs something at least once a
day, and the list says when each person was last heard from: quiet after two days. It also says whether the link is up
and how many changes are not sent.

## What stays open

- **Two histories.** The relay can show two people different lists from some point on. It is seen when an event or a
  snapshot of one reaches the other, or when they compare the check code (`digest`); until then it looks like silence.
- **The relay together with someone in the list, or taken out.** They can give a new person, or someone who was away for more than
  two snapshots, a snapshot with changes left out (never with changed ones); someone who does not yet know of the
  removal can be shown events in the old key.
- **The owner's computer.** Only it lets people in for good, takes them out and changes the key. While it is off, a
  used link's holder could still read new events with the relay's help. If it is lost, nobody can change the people.
- **The relay loses its storage.** The copies stop with `rolled_back` and stay readable; the list has to be shared again.
- **No forward secrecy inside a key's life.** Whoever takes a computer's files reads all that key opens.

## Limits at the relay

5 people with invitations; an event 64 KB, a snapshot 1 MB, 8 MB since the last snapshot; 120 events a minute from one person,
3000 events and 32 MB a day in a list; 10 connections; 20 lists made by one computer, 10,000 on the relay; 30 tries to make a list
and 300 connections a minute from one address. A list nobody opens for 90 days is deleted.
