#!/usr/bin/env node
// web/src/consent.js: which messages of the phone's relay session carry something of the user's to an AI service and so
// wait for their permission. The iPhone's cases (ios/RealKit realkit-check consent.swift) and the page's own calls.
import { needsConsent, isPassive } from '../../web/src/consent.js';

const results = [];
function check(name, ok, evidence = '') {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${evidence !== '' ? `  — ${evidence}` : ''}`);
}

const held = [
  ['a message, an answer, a key', 'POST', '/api/agents/a1/send', '{"text":"hi","submit":true}'],
  ['a chat with a message', 'POST', '/api/agents', '{"spaceId":"acme","prompt":"Fix it"}'],
  ['a chat with a name', 'POST', '/api/agents', '{"spaceId":"acme","name":"api"}'],
  ['a branch with a name', 'POST', '/api/agents/a1/branch', '{"name":"try-b"}'],
  ['a chat renamed', 'PATCH', '/api/agents/a1', '{"name":"api"}'],
  ['a photo or file', 'POST', '/api/uploads?name=photo.jpg', ' '],
  ['a Space', 'POST', '/api/spaces', '{"title":"Acme","root":"~/acme"}'],
  ['a project', 'POST', '/api/spaces/acme/projects', '{"name":"api"}'],
  ['a note', 'POST', '/api/notes', '{"text":"words"}'],
  ['a note changed', 'PATCH', '/api/notes/n1', '{"text":"words","remindAt":1}'],
  ["a note's photo or recording", 'POST', '/api/notes/n1/files?name=voice.m4a', ' '],
  ['Transcribe, Split, Keep One Note', 'POST', '/api/notes/n1/voice', '{"name":"voice.m4a"}'],
  ['Place Automatically', 'POST', '/api/notes/n1/place', '{}'],
  ['a part of a note', 'POST', '/api/notes/n1/for-chat', '{"text":"words"}'],
  ['Proactive: Yes', 'POST', '/api/proactive/moments/m1/yes', '{}'],
  ['Proactive: a comment', 'POST', '/api/proactive/moments/m1/feedback', '{"comment":"less"}'],
  ['Proactive: No with a comment', 'POST', '/api/proactive/moments/m1/no', '{"reason":"done","comment":"less"}'],
  ['Proactive: turned on', 'PUT', '/api/proactive/level', '{"spaceId":"acme","level":"light"}'],
  ['Proactive: Look Now', 'POST', '/api/proactive/run', '{"spaceId":"acme"}'],
  ['a route nobody listed', 'POST', '/api/something/new', '{}'],
  ['a body on a DELETE', 'DELETE', '/api/notes/n1', '{}'],
];
const open = held.filter(([, m, p, b]) => !needsConsent(m, p, b)).map(([name]) => name);
check(`each of the ${held.length} calls that carry something of the user's needs consent, an unknown one too`, !open.length, open.join(', '));

const free = [
  ['GET', '/api/agents'], ['GET', '/api/notes?limit=5000'], ['GET', '/api/files?path=a.md'],
  ['POST', '/api/feedback', '{"id":"x","text":"words"}'], // to Real's author, on the person's own Send
  ['POST', '/api/push/subscribe', '{"subscription":{}}'], ['POST', '/api/push/unsubscribe', '{"endpoint":"x"}'], ['POST', '/api/push/test', '{}'],
  ['POST', '/api/agents/search', '{"q":"api"}'], ['POST', '/api/trust', '{"path":"/w"}'],
  ['POST', '/api/agents/a1/seen', '{}'], ['POST', '/api/agents/a1/resume'], ['POST', '/api/agents/a1/stop'], ['POST', '/api/agents/a1/paths', '{"paths":["a.md"]}'],
  ['POST', '/api/agents', '{"spaceId":"acme"}'], ['POST', '/api/agents/a1/branch', '{}'], ['PATCH', '/api/agents/a1', '{"pinned":true}'],
  ['PATCH', '/api/notes/n1', '{"remindAt":null}'], ['PATCH', '/api/notes/n1', '{"spaceId":"acme","projectId":null}'],
  ['POST', '/api/notes/n1/work', '{"agentId":"a1"}'], ['POST', '/api/notes/n1/for-chat', '{}'], ['DELETE', '/api/notes/n1/voice?name=v.m4a'],
  ['PUT', '/api/proactive/level', '{"spaceId":"acme","level":"off"}'], ['PUT', '/api/proactive/quiet', '{"quiet":null}'],
  ['POST', '/api/proactive/moments/m1/yes', '{"edit":true}'], ['POST', '/api/proactive/moments/m1/later', '{"until":1}'],
  ['POST', '/api/proactive/moments/m1/no', '{"reason":"done"}'], ['POST', '/api/proactive/moments/m1/feedback', '{"rating":4}'],
  ['POST', '/api/proactive/moments/m1/seen', '{}'],
];
const blocked = free.filter(([m, p, b]) => needsConsent(m, p, b)).map(([m, p]) => `${m} ${p}`);
check(`reading, notifications, marks, reminders and pins don't (${free.length} calls)`, !blocked.length, blocked.join(', '));

const quiet = [
  '{"type":"resize","cols":80,"rows":24}', '{"type":"resize","cols":80,"rows":24,"refit":true}', '\x1b[I', '\x1b[O',
  '\x1b[<64;10;5M', '\x1b[<65;10;5M\x1b[<65;10;5M', '\x1b[M`!!', '\x1b[96;4;5M', '\x1b[?65;1;9c',
  '\x1b[>0;276;0c', '\x1b[12;40R', '\x1b[0n', '\x1b[8;24;80t', '\x1b[?2026;2$y', '\x1b]11;rgb:1f1f/1f1f/1f1f\x1b\\', '\x1b]4;1;rgb:cdcd/3131/3131\x07',
];
const typed = [
  'a', '\r', '\x1b', '\t', '\x03', '\x1b[A', '\x1b[B\r', '\x1b[Z', '\x1b[200~hello\x1b[201~', '\x1b[<0;10;5M', '\x1b[<0;10;5m', '\x1b[M !!',
  '\x1b[<64;10;5Mhello', 'hello\x1b[0n', '\x1b[0n\r', '{"type":"resize","cols":80,"rows":24} x', '{"type":"resize","cols":80,"rows":24,"a":"b"}', '\x1b[0n\n', '',
];
const wrong = [...quiet.filter((t) => !isPassive(t)), ...typed.filter(isPassive)];
check('a terminal may be shown, resized and scrolled; keys, pastes and taps wait', !wrong.length, wrong.map((t) => JSON.stringify(t)).join(' | '));

const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
