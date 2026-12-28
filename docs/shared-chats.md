# Shared chats: what a guest sees

Off unless `people: true` in `config.json`; then the pages of the Mac, Windows and the phone's web page have it, the iPhone
app not yet. A person you know
([people.md](people.md)) sees a chat live in their own Real, and cannot write. It works while your computer is on;
nothing is kept at the relay.

Code: `server/lib/chat-share.js` (both halves), `chat-feed.js` (what is shown), `redact.js` (keys), `share-policy.js` (Spaces).

## What leaves your computer

Messages, steps (the command or file, and up to 600 characters of output) and the agent's questions, made from the
transcript for the guest. Not the terminal, files, attachments, other chats, accounts, or ids that tell a size.

Before titles and output are cut, every text of a record is cleaned, and these become `••••`: keys of known kinds; what
stands by a name (`DB_PASS=…`, "the password is …", `пароль: …`, a field, a table's column); passwords in commands
(`curl -u`, `mysql -p`), headers, cookies and addresses; random letters and digits with no name near; values of the
`.env` files of the chat's folder and those above it up to the repository; the words the owner adds. The home folder becomes `~`.

**It cannot find everything.** Of 20 examples by someone who had not seen the filter it hid 18 the first time; both misses are
fixed, and other examples will find others. Most likely to pass: a password of ordinary words with no name near, a `.env` in a folder below,
customers' data, a secret retold in words. In return some harmless text is hidden: about one line in 600 of this repository.

## From now on

The owner's Real remembers where the transcript was and every message in it. Not sure means not shown.

| What happens | The guest |
|---|---|
| `/rewind` in Claude Code | **still sees the messages that were taken back**, also when they come later: Claude Code keeps them in the transcript. The Share window says so |
| the transcript is written anew; a rewind in Codex | sees what is later than the start of sharing and was not there then |
| `/clear` | goes on in the new transcript |
| `/branch`, Branch… | stays with the first chat |
| `/resume` of another chat in the same terminal | paused, not a word of it |
| the same transcript in another account's folder | goes on |
| the place cannot be found | paused |

## Spaces closed to sharing

`share-policy.json`. Asked when a chat is shared and again before each packet; an error, an unknown Space or a file that
does not read is a no. The chat's Space and the Space of its folder both count, and the folders of a Space that was
removed from Real. A closed Space's report sent to a shared chat (`orbit send`) shows as hidden there. The agent may still retell it, and
an agent on your computer has other ways out: this guards against mistakes.

## What stays open

- A message another chat sent here before this version, or from a chat Real cannot name, is shown.
- What a guest has seen, they may have copied.
