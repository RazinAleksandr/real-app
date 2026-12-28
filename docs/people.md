# People: keys and threats

Off unless `people: true` in `config.json`; then the pages of the Mac, Windows and the phone's web page have it, the iPhone
app not yet. Code: `server/lib/people.js`.

A person is a pair of Reals: yours and theirs. One link, used once, connects them; chats and lists are then shared
without links. Nothing is stored at the relay: the two talk only when both computers are on.

## Keys

Every pair has its own, so two people cannot tell from their keys that they know the same person.

| Key | Whose | For |
|---|---|---|
| door secret | the one who invited | its SHA-256 is the door's address at the relay; without it nobody can hold the door |
| door key (X25519) | the one who invited | Noise NK, as with phones; the public half is in the link |
| token | the one who joined; the other keeps its SHA-256 | being let in again. The guest makes it, so a lost answer does not use up the link for nobody |
| link secret | whoever has the link; the inviter keeps its SHA-256 | exchanged for the token once, within 24 hours |

Your name is what you write the first time you invite or join. The computer's name, which often holds its owner's, is never
sent.

The link is `<relay>/#join=v1.<door>.<key>.<secret>`. It names nobody and nothing. The relay's page takes it out of the
address at once and offers to copy it for Real.

After the handshake a person can send only `{t: 'p', k: '<kind>…'}` of the kinds a module asked for. There is no HTTP inside,
and the code phones come through (`lib/relay.js`) is not involved. Limits: 1 MB a message, 600 messages a minute, 50 people.

## What it protects from

| Who | Cannot | Can |
|---|---|---|
| the relay | read names or words, change them, pose as either side | see which two addresses share a door, when, how much; cut them off |
| who found a used or old link | join | nothing |
| who opens the link first | | be let in under any name they type: the owner is told, and can disconnect them |
| a person | reach the API, files, terminals, other people | fill their own door with connections |
| someone disconnected | connect; send | keep what they were shown |

## What stays open

- **The page of the link** comes from the relay: whoever controls it could read the link as the page opens. Pasting the
  link in Real avoids it. The phones' pairing link is the same.
- **`people.json` stolen:** the thief can pose as you to the people you joined, and hold the doors of those you invited.
- **The computer lost:** the people are lost with it, and have to be invited again.
- **Disconnected while their computer was off:** they hear it when it is on again, for a month.
