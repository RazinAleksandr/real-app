// Pick a native turn to export, or inspect a .realshare before creating its private working copy.
import { useEffect, useRef, useState } from 'react';
import { request, RELAY_MODE } from '../api.js';
import Icon from '../icons.jsx';
import { isApp, pickFolder, post as nativePost } from '../app.js';
import { openAgent, refresh, resumeAgent, setState, toast, useApp } from '../state.js';

export const canShareHere = () => !RELAY_MODE && (isApp() || ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname));
export const showShare = (id, messageId) => setState({ shareDialog: { id, messageId }, contextMenu: null });
const post = (action, data) => request('POST', '/api/shares/' + action, data);
const size = n => n < 1024 ? n + ' B' : n < 1048576 ? Math.ceil(n / 1024) + ' KiB' : (n / 1048576).toFixed(1) + ' MiB';

function suggestedRemote(link) {
  try {
    const url = new URL(link);
    const repo = url.searchParams.get('repo');
    return url.protocol === 'realhandoff:' && url.host === 'open' && repo ? 'https://' + repo + '.git' : '';
  } catch { return ''; }
}

function SettingsPreview({ settings }) {
  if (!settings) return null;
  const keys = Object.keys(settings.values || {});
  return <details><summary>Session settings</summary>
    {keys.map(k => <p key={k}><strong>{k}</strong> · {String(settings.values[k])}</p>)}
    {settings.instructions && <details><summary>Personal instructions included</summary><pre>{settings.instructions}</pre></details>}
    {settings.services?.length > 0 && <p>Tools to configure on the receiving Mac: {settings.services.join(', ')}</p>}
    {!settings.available && <p>The harness could not report all its settings. The native history and recorded model are included.</p>}
    {!keys.length && !settings.instructions && settings.available && <p>Uses the agent defaults.</p>}
  </details>;
}
export function ShareDialog() {
  const view = useApp(s => s.shareDialog);
  if (!view) return null;
  return <ShareForm key={view.id || view.link || 'import'} view={view} />;
}
function ShareForm({ view }) {
  const [source, setSource] = useState(null);
  const turns = source?.turns || [];
  const [includeFiles, setIncludeFiles] = useState(false);
  const [turn, setTurn] = useState('');
  const [plan, setPlan] = useState(null);
  const [selected, setSelected] = useState([]);
  const [handoff, setHandoff] = useState(null);
  const [info, setInfo] = useState(null);
  const spaces = useApp(s => s.spaces);
  const currentSpace = useApp(s => s.selectedSpaceId);
  const [spaceId, setSpaceId] = useState(currentSpace || '');
  const [projectId, setProjectId] = useState('');
  const space = spaces.find(s => s.id === spaceId);
  const [repository, setRepository] = useState('');
  const [remote, setRemote] = useState('');
  const [link, setLink] = useState(view.link || '');
  const [published, setPublished] = useState('');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const requestId = useRef(crypto.randomUUID());
  const dialog = useRef(null);
  useEffect(() => {
    const previous = document.activeElement;
    dialog.current.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, []);
  const chosen = turns.find(t => t.key === turn);
  const turnCount = chosen ? turns.length - turns.indexOf(chosen) : 0;
  const availableFiles = plan?.added.filter(f => !f.unavailable) || [];
  const close = () => setState({ shareDialog: null });
  useEffect(() => {
    let active = true;
    if (!view.id) {
      request('GET', '/api/shares/destination').then(async ({ remote: saved }) => {
        if (!active) return;
        if (!view.link) { setRemote(current => current || saved || ''); return; }
        if (!saved) { setRemote(suggestedRemote(view.link)); return; }
        setRemote(saved);
        setBusy(true);
        const result = await post('open-link', { link: view.link, remote: saved });
        if (active) load(result.handoff, result.info);
      }).catch(e => active && setError(e.message)).finally(() => active && setBusy(false));
      return () => { active = false; };
    }
    request('GET', '/api/shares/turns?id=' + encodeURIComponent(view.id)).then(async result => {
      if (!active) return;
      const list = result.turns;
      setSource(result);
      setIncludeFiles(!!(result.repository || result.attached));
      setRemote(result.destination || '');
      setRepository(result.attached || '');
      const offset = Number(/^m(\d+)/.exec(view.messageId || '')?.[1]);
      const choice = Number.isFinite(offset) ? [...list].reverse().find(t => t.end > offset) : list[0];
      if (choice) {
        setTurn(choice.key);
        if (result.destination) {
          setBusy(true);
          const review = await post('prepare', { id: view.id, turn: choice.key, repository: result.attached || result.repository });
          if (active) setPlan(review);
        }
      }
      else setError(list.length ? 'This turn is still in progress.' : 'This chat has no completed turns to share.');
    }).catch(e => active && setError(e.message)).finally(() => active && setBusy(false));
    return () => { active = false; };
  }, [view]);
  async function act(fn) {
    setBusy(true); setError('');
    try { await fn(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  async function preview() {
    const folder = includeFiles ? (repository.trim() || source.repository) : null;
    setPlan(await post('prepare', { id: view.id, turn, repository: folder }));
    setSelected([]);
  }
  async function save() {
    const { path } = await post('export', { token: plan.token, selected });
    toast({ title: 'Chat saved to Downloads', body: path, timeout: 10000 });
    close();
  }
  async function copyLink(value) {
    if (nativePost('copyShareLink', { link: value })) { setCopied(true); return; }
    try { await navigator.clipboard.writeText(value); setCopied(true); }
    catch { setCopied(false); }
  }
  async function publish() {
    const { link: value } = await post('publish', { token: plan.token, selected, remote: remote.trim() });
    setPublished(value);
    await copyLink(value);
  }
  function load(data, result) {
    requestId.current = crypto.randomUUID();
    setInfo(result); setHandoff(data); setRepository(result.projectRemote || '');
  }
  async function inspectLink() {
    const result = await post('open-link', { link: link.trim(), remote: remote.trim() });
    load(result.handoff, result.info);
  }
  async function inspect(file) {
    setInfo(null); setHandoff(null); setRepository('');
    if (!file) return;
    if (file.size > 178 * 1024 * 1024) throw new Error('This handoff exceeds the import limit.');
    let data;
    try { data = JSON.parse(await file.text()); } catch { throw new Error('Choose a valid .realshare file.'); }
    const result = await post('inspect', { handoff: data });
    load(data, result);
  }
  async function receive() {
    const destination = space ? { spaceId: space.id, projectId: projectId || null } : null;
    const { id } = await post('import', { handoff, repository, requestId: requestId.current, destination });
    await refresh();
    close(); openAgent(id);
    await resumeAgent(id);
  }
  function folderField(label) {
    return <div className="share-field"><label htmlFor="share-folder">{label}</label>
      <div className="share-folder"><input id="share-folder" type="text" placeholder="/path/to/repository"
        value={repository} disabled={busy} onChange={e => { setRepository(e.target.value); setError(''); }} />
        {isApp() && <button className="btn" disabled={busy} onClick={() => act(async () => {
          const dir = await pickFolder(repository);
          if (dir) setRepository(dir);
        })}>Browse…</button>}</div>
    </div>;
  }
  const selecting = view.id && !plan;
  const title = published ? 'Share link ready' : view.id ? (plan ? 'Review share' : 'Share from here') : 'Open shared chat';
  const canProceed = view.id ? turn && (!includeFiles || source?.repository || repository.trim())
    : info?.installed && (!info.repository || repository.trim());
  function onKeyDown(e) {
    if (e.key === 'Escape' && !busy) { e.stopPropagation(); close(); }
    if (e.key !== 'Tab') return;
    const controls = Array.from(dialog.current.querySelectorAll('button:enabled, input:enabled, select:enabled, summary')).filter(el => el.getClientRects().length);
    const first = controls[0], last = controls.at(-1);
    if (!first || (e.shiftKey ? e.target === first || e.target === dialog.current : e.target === last)) {
      e.preventDefault();
      (e.shiftKey ? last : first)?.focus();
    }
  }
  return <div className="modal-backdrop share-backdrop" onMouseDown={e => !busy && e.target === e.currentTarget && close()} onKeyDown={onKeyDown}>
    <section ref={dialog} tabIndex={-1} className="modal share-chat" role="dialog" aria-modal="true" aria-labelledby="share-title">
      <header className="share-header">
        <div><h3 id="share-title">{title}</h3>
          {source?.name && <p className="share-chat-name">{source.name}</p>}</div>
        <button className="share-close" type="button" aria-label="Close dialog" disabled={busy} onClick={close}><Icon name="close" /></button>
      </header>
      <div className="share-body" aria-busy={busy}>
        {published && <div className="share-field"><label htmlFor="share-result">{copied ? 'Link copied to clipboard' : 'Link to this chat'}</label>
          <input id="share-result" className="share-url" readOnly value={published} onFocus={e => e.target.select()} />
          <p>Anyone opening this link needs read access to the handoff repository.</p></div>}
        {selecting && <>
          <div className="share-field"><label htmlFor="share-through">Conversation through</label>
            <div className="share-select"><select id="share-through" value={turn} disabled={busy || !turns.length}
              onChange={e => { setTurn(e.target.value); setError(''); }}>
              {!turn && <option value="">{source ? 'Choose a completed turn' : 'Loading conversation…'}</option>}
              {turns.map((t, i) => <option key={t.key} value={t.key}>{i === 0 ? 'All completed turns' :
                'Turn ' + (turns.length - i) + ' · ' + (t.prompt || t.reply || 'Completed turn')}</option>)}
            </select><Icon name="chevronDown" size={14} /></div>
          </div>
          {chosen && <div className="share-cutoff"><Icon name="chat" /><div>
            <span>Through turn {turnCount} of {turns.length}</span>
            <p>{chosen.prompt || chosen.reply}</p>
          </div></div>}
          <div className="share-project">
            <label className="share-toggle"><input type="checkbox" checked={includeFiles} disabled={busy || !source}
              onChange={e => { setIncludeFiles(e.target.checked); setError(''); }} /> Include project files</label>
            <p>{source?.repository ? source.repository : 'You can share the conversation on its own or attach a Git repository.'}</p>
            {includeFiles && !source?.repository && folderField('Git repository to include')}
          </div>
        </>}
        {plan && !published && <>
          <div className="share-summary"><Icon name="chat" /><div><strong>Conversation</strong>
            <p>{turnCount} completed {turnCount === 1 ? 'turn' : 'turns'} · {plan.kind === 'codex' ? 'Codex' : 'Claude Code'} · {size(plan.historyBytes)}</p>
            <p>Includes messages, tool calls and results.</p>
            <SettingsPreview settings={plan.settings} /></div></div>
          <div className="share-summary"><Icon name="folder" /><div><strong>{plan.repository || 'No project files'}</strong>
            {plan.repository ? <>
              <p>{plan.historical ? 'Files saved at this turn' : 'Current files at export'} · <code>{plan.head.slice(0, 10)}</code></p>
              {plan.commitBytes > 0 && <p>Includes unpublished commits ({size(plan.commitBytes)}).</p>}
              {plan.changed.length > 0 && <details><summary>{plan.changed.length} changed files · {size(plan.changeBytes)}</summary>
                {plan.changed.map(f => <div key={f}><code>{f}</code></div>)}</details>}
            </> : <p>The recipient continues in an empty working folder.</p>}
          </div></div>
          {plan.added.length > 0 && <fieldset className="share-new-files"><legend>Include new files</legend>
            {availableFiles.length > 1 && <button type="button" className="share-link" disabled={busy}
              onClick={() => setSelected(selected.length === availableFiles.length ? [] : availableFiles.map(f => f.name))}>
              {selected.length === availableFiles.length ? 'Clear selection' : 'Select all'}</button>}
            <div>{plan.added.map(f => <label key={f.name}><input type="checkbox" disabled={busy || f.unavailable}
              checked={selected.includes(f.name)} onChange={e => setSelected(e.target.checked ? [...selected, f.name] : selected.filter(n => n !== f.name))} />
              <span>{f.name}</span><small>{f.unavailable ? 'unavailable' : size(f.size)}</small></label>)}</div>
          </fieldset>}
          <div className="share-field"><label htmlFor="git-destination">Private handoff repository</label>
            <input id="git-destination" className="share-url" value={remote} disabled={busy} placeholder="Git clone URL (HTTPS or SSH)"
              onChange={e => setRemote(e.target.value)} />
            <p>Use a separate private repository on GitLab or GitHub. Real remembers it on this Mac.</p></div>
        </>}
        {!view.id && <>
          {!info && <div className="share-field"><label htmlFor="share-link">Real Git link</label>
            <input id="share-link" className="share-url" value={link} placeholder="realhandoff://…" disabled={busy}
              onChange={e => {
                const next = e.target.value;
                if (!remote || remote === suggestedRemote(link)) setRemote(suggestedRemote(next));
                setLink(next); setError('');
              }} />
            {link && <><label htmlFor="receive-remote">Private handoff repository</label>
              <input id="receive-remote" className="share-url" value={remote} placeholder="Git clone URL (HTTPS or SSH)" disabled={busy}
                onChange={e => setRemote(e.target.value)} /></>}
          </div>}
          {!view.link && <div className="share-field"><label htmlFor="share-file">Chat handoff file</label>
            <input id="share-file" type="file" accept=".realshare" disabled={busy} onChange={e => act(() => inspect(e.target.files?.[0]))} /></div>}
          {info && <>
            <div className="share-summary"><Icon name="chat" /><div><strong>{info.name}</strong>
              <p>{info.kind === 'codex' ? 'Codex' : 'Claude Code'} {info.version}{info.model && ' · ' + info.model}</p>
              <p>{info.prompt}</p>
              {info.reply && <details><summary>Last reply</summary><p>{info.reply}</p></details>}
              <SettingsPreview settings={info.settings} /></div></div>
            {info.repository ? <>
              <div className="share-summary"><Icon name="folder" /><div><strong>{info.repository}</strong>
                <p>{info.historical ? 'Files saved at this turn' : 'Files from export time'} · <code>{info.head?.slice(0, 10)}</code></p></div></div>
              {folderField(info.projectRemote ? 'Project clone URL or local folder' : 'Your local clone of ' + info.repository)}
            </> : <p>This conversation opens in a new, empty working folder.</p>}
            <div className="share-placement">
              <div className="share-field"><label htmlFor="share-space">Space</label>
                <div className="share-select"><select id="share-space" value={space?.id || ''} disabled={busy}
                  onChange={e => { setSpaceId(e.target.value); setProjectId(''); setError(''); }}>
                  <option value="">Choose automatically</option>
                  {spaces.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}
                </select><Icon name="chevronDown" size={14} /></div>
              </div>
              <div className="share-field"><label htmlFor="share-project">Project</label>
                <div className="share-select"><select id="share-project" value={projectId} disabled={busy || !space?.projects?.length}
                  onChange={e => { setProjectId(e.target.value); setError(''); }}>
                  <option value="">{space ? 'General' : 'Choose automatically'}</option>
                  {space?.projects?.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
                </select><Icon name="chevronDown" size={14} /></div>
              </div>
            </div>
            {!info.installed && <p role="alert">Install {info.kind === 'codex' ? 'Codex' : 'Claude Code'} to continue.</p>}
          </>}
        </>}
        {error && <p className="share-error" role="alert"><Icon name="info" />{error}</p>}
      </div>
      <footer className="share-footer">
        {published ? <>
          <button className="btn" onClick={() => setState({ shareDialog: { link: published } })}>Open link in Real</button>
          <button className="btn" onClick={() => copyLink(published)}>Copy link again</button>
          <button className="btn primary" onClick={close}>Done</button>
        </> : <>
          <button className="btn" disabled={busy} onClick={plan ? () => { setPlan(null); setError(''); } : close}>{plan ? 'Back' : 'Cancel'}</button>
          {plan && <button className="btn" disabled={busy} onClick={() => act(save)}>Save to Downloads</button>}
          {plan ? <button className="btn primary" disabled={busy || !remote.trim()} onClick={() => act(publish)}>{busy ? 'Working…' : 'Copy Git link'}</button>
            : !view.id && !info && link ? <button className="btn primary" disabled={busy || !remote.trim()} onClick={() => act(inspectLink)}>{busy ? 'Opening…' : 'Open Git link'}</button>
            : <button className="btn primary" disabled={busy || !canProceed} onClick={() => act(view.id ? preview : receive)}>
              {busy ? 'Working…' : view.id ? 'Review share' : 'Open as new chat'}</button>}
        </>}
      </footer>
    </section>
  </div>;
}
