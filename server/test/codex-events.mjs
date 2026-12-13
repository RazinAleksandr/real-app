// Protocol activity must survive a journal whose tail has no turn boundary.
import assert from 'node:assert/strict';
import { codexStatus } from '../lib/codex.js';
assert.equal(codexStatus({ turn: null }, { alive: true, pid: 123, activity: { status: 'working' } }).status, 'working');
assert.equal(codexStatus({ turn: 'idle' }, null).status, 'unknown');
console.log('PASS protocol status overrides truncated history; external history is unknown');

const { CodexActivity } = await import('../lib/codex-protocol.js');
const a = new CodexActivity({ id: 'root', status: { type: 'idle' } });
const event = (method, params = {}) => a.accept(method, { threadId: 'root', ...params });
event('turn/started', { turn: { id: 'one' } });
for (let i = 0; i < 1000; i++) event('item/agentMessage/delta', { delta: 'x'.repeat(1024) });
event('thread/status/changed', { status: { type: 'idle' } });
assert.equal(a.status, 'working');
a.accept('turn/completed', { threadId: 'child', turn: { id: 'one', status: 'completed' } });
assert.equal(a.status, 'working');
assert.equal(event('thread/status/changed', { status: { type: 'active', activeFlags: ['waitingOnUserInput'] } }).kind, 'needs_input');
event('item/agentMessage/delta', { delta: 'unrelated' });
assert.equal(a.status, 'needs_input');
event('thread/status/changed', { status: { type: 'active', activeFlags: [] } });
assert.equal(a.status, 'working');
assert.equal(event('turn/completed', { turn: { id: 'one', status: 'completed' } }).kind, 'done');
assert.equal(event('turn/completed', { turn: { id: 'one', status: 'completed' } }), null);
event('turn/started', { turn: { id: 'two' } });
event('turn/completed', { turn: { id: 'one', status: 'completed' } });
assert.equal(a.status, 'working');
assert.equal(event('turn/completed', { turn: { id: 'two', status: 'interrupted' } }), null);
assert.equal(a.status, 'idle');
event('turn/started', { turn: { id: 'three' } });
assert.equal(event('turn/completed', { turn: { id: 'three', status: 'failed' } }), null);
assert.equal(a.status, 'failed');
for (let i = 0; i < 10000; i++) { event('turn/started', { turn: { id: `t${i}` } }); event('turn/completed', { turn: { id: `t${i}`, status: 'completed' } }); }
assert.equal(a.completed.size, 32);
console.log('PASS long streams, early idle, child turns, waiting, stale/duplicate events, cancellation, failure, bounded memory');
