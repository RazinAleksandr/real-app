// Regression for importing a selected turn while the same paginated thread is installed on the receiving Mac.
// Runs against the installed Codex CLI in disposable profiles, without sending a model request.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'real-share-codex-'));
process.env.HOME = temp;
process.env.ORBIT_HOME = path.join(temp, 'orbit');
process.env.ORBIT_CONTEXTS_FILE = path.join(temp, 'contexts.json');
process.env.OPENAI_BASE_URL = 'http://127.0.0.1:1/v1';
process.env.OTEL_SDK_DISABLED = 'true';
// Nothing leaves the computer: Codex's model list and plugin sync fail at once on a closed loopback port, so the test
// does not depend on the network. thread/resume takes about 6 s here: Codex retries the model list before it answers.
process.env.HTTPS_PROXY = process.env.HTTP_PROXY = 'http://127.0.0.1:1';
process.env.NO_PROXY = '127.0.0.1,localhost';
delete process.env.OPENAI_API_KEY;
delete process.env.CODEX_API_KEY;
const { independentCodexHistory, packCodexPrefixes } = await import('../lib/share-codex-history.js');
const { nativeTurns, restoreNative, withCodexServer } = await import('../lib/share-session.js');
const { findRollout } = await import('../lib/codex.js');
const { spawnPty } = await import('../lib/pty.js');
const { CODEX_BIN } = await import('../lib/util.js');

// Verify what the native backend actually applies when the remote terminal omits its CLI options. The client reaches
// Real's gateway the way Codex's terminal does, from the gateway's --remote arguments and environment: a Unix socket
// on a Mac, loopback TCP with a bearer token on Windows (ORBIT_CODEX_TCP=1 picks it here).
async function checkRemotePermissions(home, cwd, id) {
  const { acquireBackend, terminalGateway } = await import('../lib/codex-protocol.js');
  const { sharedCodexOptions } = await import('../lib/share-settings.js');
  const { WebSocket } = await import('ws');
  const { connect } = await import('node:net');
  const { once } = await import('node:events');
  const backend = await acquireBackend(home, cwd);
  let gateway, client;
  try {
    gateway = await terminalGateway(backend, { shared: sharedCodexOptions({ sharedPreferences: {} }) }, () => {}, () => {});
    const { args, env } = gateway.remote;
    const remote = args[args.indexOf('--remote') + 1];
    const tokenEnv = args.includes('--remote-auth-token-env') ? args[args.indexOf('--remote-auth-token-env') + 1] : null;
    const tcp = process.platform === 'win32' || !!process.env.ORBIT_CODEX_TCP;
    assert.equal(tcp, remote.startsWith('ws://127.0.0.1:') && !!env[tokenEnv], remote);
    client = remote.startsWith('unix://')
      ? new WebSocket('ws://localhost', { createConnection: () => connect(remote.slice('unix://'.length)) })
      : new WebSocket(remote, { headers: { Authorization: 'Bearer ' + env[tokenEnv] } });
    await once(client, 'open');
    // One listener for the whole connection. Codex sends thread/status/changed and the thread/resume reply within a
    // millisecond: when one read brings both, ws emits them in the same tick, and a once() per message misses the reply.
    const replies = new Map(), received = [];
    client.on('message', bytes => {
      const m = JSON.parse(bytes);
      received.push(m.method || 'reply ' + m.id);
      if (!m.method) replies.get(m.id)?.(m);
    });
    const request = (seq, method, params) => new Promise((resolve, reject) => {
      const failed = why => reject(new Error(`${method}: ${why}; received: ${received.join(', ') || 'nothing'}`));
      const timer = setTimeout(failed, 30000, 'no reply in 30 s');
      client.once('close', () => { clearTimeout(timer); failed('the connection closed'); });
      replies.set(seq, m => { clearTimeout(timer); m.error ? failed(m.error.message) : resolve(m.result); });
      client.send(JSON.stringify({ id: seq, method, params }));
    });
    await request(1, 'initialize', { clientInfo: { name: 'real_test', version: '1' } });
    client.send(JSON.stringify({method:'initialized', params:{}}));
    const result = await request(2, 'thread/resume', {threadId:id});
    assert.equal(result.approvalPolicy, 'on-request');
    assert.equal(result.sandbox?.type, 'workspaceWrite');
    console.log('PASS the native Codex backend applies the imported chat’s approvals and workspace sandbox');
  } finally {
    client?.terminate(); gateway?.close(); backend.release();
    // Stop the profile's backend now, not after its idle second, so it writes nothing into the removed profile.
    const exited = backend.proc.exitCode === null && backend.proc.signalCode === null && once(backend.proc, 'exit');
    backend.close(); await exited;
  }
}

async function checkTerminal(home, work, id) {
  const loopback = 'http://127.0.0.1:1';
  await fs.writeFile(path.join(home, 'auth.json'), JSON.stringify({ OPENAI_API_KEY: 'synthetic-local-test' }));
  await fs.writeFile(path.join(home, 'config.toml'), [
    'check_for_update_on_startup=false', 'model_provider="fixture"', '[model_providers.fixture]',
    'name="Local fixture"', 'base_url="' + loopback + '/v1"', 'wire_api="responses"',
    '[projects.' + JSON.stringify(await fs.realpath(work)) + ']', 'trust_level="trusted"'
  ].join('\n'));
  // --no-daemon: the terminal reads the imported thread with its own app-server, as Real's backend would, and leaves
  // no managed app-server daemon running in the scratch profile after the test.
  const terminal = spawnPty(CODEX_BIN, ['resume', '--no-daemon', '-C', work, id], { cwd: work, env: {
    PATH: process.env.PATH, HOME: temp, CODEX_HOME: home, OTEL_SDK_DISABLED: 'true', GIT_ALLOW_PROTOCOL: 'file',
    OPENAI_BASE_URL: loopback + '/v1', HTTPS_PROXY: loopback, HTTP_PROXY: loopback, NO_PROXY: '127.0.0.1,localhost'
  } });
  const closed = new Promise(resolve => terminal.onExit(resolve));
  let output = '', timer;
  try {
    await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('The resumed Codex terminal did not show the shared questions and replies.')), 25000);
      terminal.onData(chunk => {
        output += chunk;
        if (chunk.includes('\x1b[6n')) terminal.write('\x1b[1;1R');
        const text = output.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/\s/g, '');
        if (/Inherited.*Inheritedreply.*Selected.*Selectedreply/s.test(text)) resolve();
      });
    });
  } finally { clearTimeout(timer); terminal.kill(); await closed; }
}

try {
  const sender = path.join(temp, 'sender'), recipient = path.join(temp, 'recipient');
  const work = path.join(temp, 'project');
  await fs.mkdir(work);
  await fs.mkdir(recipient);
  const sessions = path.join(sender, 'sessions', '2026', '01', '01');
  await fs.mkdir(sessions, { recursive: true });
  const sourceId = randomUUID(), stamp = new Date().toISOString();
  const header = { type: 'session_meta', payload: { id: sourceId, session_id: sourceId, timestamp: stamp,
    cwd: work, originator: 'codex_cli_rs', cli_version: '0.175.0', source: 'cli', model_provider: 'openai', history_mode: 'paginated' } };
  function turn(text) {
    const turn_id = randomUUID(), call_id = randomUUID();
    return [
      { type: 'event_msg', payload: { type: 'task_started', turn_id } },
      { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } },
      { type: 'event_msg', payload: { type: 'item_completed', thread_id: sourceId, turn_id,
        item: { type: 'UserMessage', id: randomUUID(), content: [{ type: 'text', text, text_elements: [] }] } } },
      { type: 'response_item', payload: { type: 'function_call', name: 'exec_command', arguments: '{}', call_id } },
      { type: 'response_item', payload: { type: 'function_call_output', call_id, output: text + ' output' } },
      { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: text + ' reply' }] } },
      { type: 'event_msg', payload: { type: 'item_completed', thread_id: sourceId, turn_id,
        item: { type: 'AgentMessage', id: randomUUID(), content: [{ type: 'Text', text: text + ' reply' }], phase: 'final_answer' } } },
      { type: 'event_msg', payload: { type: 'task_complete', turn_id, last_agent_message: text + ' reply' } },
    ];
  }
  const encode = (rows, start = 0) => Buffer.from(rows.map((r, i) => JSON.stringify({ timestamp: stamp, ordinal: start+i, ...r })).join('\n') + '\n');
  const parentRows = [header, ...turn('Inherited')];
  const parent = encode(parentRows);
  const parentFile = path.join(sessions, 'rollout-2026-01-01T10-00-00-' + sourceId + '.jsonl');
  await fs.writeFile(parentFile, Buffer.concat([parent, encode(turn('Discarded parent turn'), parentRows.length)]));
  const child = structuredClone(header);
  child.payload.history_base = { thread_id: sourceId, end_ordinal_exclusive: parentRows.length, end_byte_offset: parent.length };
  const sharedRows = [child, ...turn('Selected')];
  const shared = encode(sharedRows, parentRows.length);
  const leaf = path.join(sessions, 'rollout-2026-01-01T11-00-00-' + sourceId + '_' + randomUUID() + '.jsonl');
  const full = Buffer.concat([shared, encode(turn('Later private turn'), parentRows.length + sharedRows.length)]);
  await fs.writeFile(leaf, full);
  const session = { kind: 'codex', history: shared.toString('base64'), turn: nativeTurns(shared, 'codex').turns[0].key };
  // The actual CLI knows the sender ID and path before the import. Reusing the ID with a temporary path used to fail.
  await withCodexServer(work, sender, rpc => rpc('thread/resume', { threadId: sourceId, path: leaf, excludeTurns: true }));
  const prefixes = await packCodexPrefixes(shared, sender);
  assert.deepEqual(prefixes, [parent.toString('base64')]);
  for (const [home, payload, local] of [[sender, session, { file: leaf, home: sender }], [recipient, { ...session, prefixes }, null]]) {
    const id = await restoreNative(payload, home, work, home, local);
    assert.notEqual(id, sourceId);
    const { thread, initialTurnsPage } = await withCodexServer(work, home, rpc => rpc('thread/resume', {
      threadId: id, excludeTurns: true, initialTurnsPage: { itemsView: 'full', sortDirection: 'asc' }
    }));
    assert.equal(thread.id, id);
    const visible = initialTurnsPage.data.map(t => t.items.map(i => i.type === 'userMessage' ? i.content[0].text : i.text));
    assert.deepEqual(visible, [['Inherited', 'Inherited reply'], ['Selected', 'Selected reply']]);
    const bytes = await fs.readFile(findRollout(id, [home]).file);
    assert.deepEqual(nativeTurns(bytes, 'codex').turns.map(t => t.prompt), ['Inherited', 'Selected']);
    assert(bytes.includes('Inherited output') && bytes.includes('Selected output'));
    assert(!bytes.includes('Later private turn') && !bytes.includes('Discarded parent turn'));
    if (home === recipient) {
      await checkTerminal(home, work, id);
      const unopened = await restoreNative(payload, home, work, home, local);
      await checkRemotePermissions(home, work, unopened);
    }
  }
  await assert.rejects(independentCodexHistory(shared, session, null, work), /copy a new link/);
  assert((await fs.readFile(leaf)).subarray(0, full.length).equals(full));
  console.log('PASS existing link on sender profile and portable Git handoff on a second profile both resume as new Codex threads, with inherited tool output and the exact cutoff.');
} finally { await fs.rm(temp, { recursive: true, force: true, maxRetries: 3 }); }
