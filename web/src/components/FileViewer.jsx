// An HTML or Markdown file from a chat's link, read-only: Preview (rendered, as in VS Code) or Raw (the text with line
// numbers). ⇧⌘V switches, Esc closes. Real never edits it; Open and Open in VS Code hand it to the Mac's apps.
import { useEffect, useMemo, useRef, useState } from 'react';
import MarkdownIt from 'markdown-it';
import { useApp, setState } from '../state.js';
import { api, fileText, fileUrl, fileBlob, RELAY_MODE, isFixtures } from '../api.js';
import { isApp, post } from '../app.js';
import { openInVscode, openFileLink, isHtml } from '../filelinks.js';
import { hostCaps, isMac } from '../lib.js';
import { stepInside, windowOpen } from '../focus.js';
// The frame has its own opaque origin. Only the viewer’s keyboard handler gets a fresh script nonce.
// The file supplies markup and inline styles; its scripts, form submissions and network requests are disabled.
function htmlPreview(text) {
  const doc = document.implementation.createHTMLDocument('');
  doc.documentElement.innerHTML = text;
  doc.querySelectorAll('base, meta[http-equiv], script, iframe, frame, object, embed, link, portal').forEach(el => el.remove());
  const policy = doc.createElement('meta');
  policy.httpEquiv = 'Content-Security-Policy';
  const nonce = Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('');
  policy.content = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'`;
  // A frameset document can omit its head.
  const head = doc.head || doc.documentElement.insertBefore(doc.createElement('head'), doc.documentElement.firstChild);
  const keys = `
    addEventListener('keydown', event => {
      const key = event.key.toLowerCase();
      const close = key === 'escape' || ((event.metaKey || event.ctrlKey) && key === 'w');
      const raw = event.metaKey && event.shiftKey && key === 'v';
      if (close || raw) {
        event.preventDefault();
        parent.postMessage(close ? 'real:preview:close' : 'real:preview:raw', '*');
      } else if (key === 'tab' && !event.metaKey && !event.ctrlKey) {
        event.preventDefault(); // its links lead nowhere: Tab goes on in the viewer
        parent.postMessage(event.shiftKey ? 'real:preview:back' : 'real:preview:next', '*');
      }
    });
    addEventListener('click', event => {
      const link = event.target.closest?.('a, area');
      if (!link) return;
      event.preventDefault();
      const href = link.getAttribute('href') || '';
      if (href.startsWith('#')) document.getElementById(href.slice(1))?.scrollIntoView();
    });
  `;
  head.prepend(policy);
  // HTML serialization can hide a script's nonce. Insert the trusted handler after the generated policy.
  const header = policy.outerHTML;
  return '<!doctype html>' + doc.documentElement.outerHTML.replace(header,
    () => header + `<script nonce="${nonce}">${keys}</script>`);
}

const MODE_KEY = 'orbit.mdView';
const savedMode = () => {
  try {
    return localStorage.getItem(MODE_KEY) === 'raw' ? 'raw' : 'preview';
  } catch {
    return 'preview';
  }
};

export const closeFileView = () => setState({ fileView: null });

// A document, not a chat message: no soft line breaks; no raw HTML (markdown-it escapes it, drops javascript: links).
const md = new MarkdownIt({ html: false, linkify: true, breaks: false });
md.linkify.set({ fuzzyLink: false, fuzzyEmail: false });
const slug = (s) =>
  s
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-');
md.renderer.rules.heading_open = (tokens, i, opts, env, self) => {
  const id = slug(tokens[i + 1]?.content || '');
  const n = (env.ids[id] = (env.ids[id] ?? -1) + 1);
  tokens[i].attrSet('id', n ? `${id}-${n}` : id);
  return self.renderToken(tokens, i, opts);
};
const external = (href) => /^(https?:|mailto:)/i.test(href);
md.renderer.rules.link_open = (tokens, i, opts, env, self) => {
  if (external(tokens[i].attrGet('href') || '')) {
    tokens[i].attrSet('target', '_blank');
    tokens[i].attrSet('rel', 'noopener noreferrer');
  }
  return self.renderToken(tokens, i, opts);
};
// A relative image is the file next to the document, read through the server like the document itself.
md.renderer.rules.image = (tokens, i, opts, env, self) => {
  const src = tokens[i].attrGet('src') || '';
  if (src && !/^(https?:|data:)/i.test(src)) {
    const p = resolve(env.dir, src);
    tokens[i].attrSet('src', RELAY_MODE || isFixtures() ? '' : fileUrl(p, env.machine));
    tokens[i].attrSet('data-path', p);
  }
  tokens[i].attrSet('alt', self.renderInlineAsText(tokens[i].children, opts, env));
  return self.renderToken(tokens, i, opts);
};

// "a/b.md", "../c.md", "./img.png" from the document's folder → an absolute path.
function resolve(dir, rel) {
  let r = rel.split(/[?#]/)[0];
  try {
    r = decodeURIComponent(r);
  } catch {}
  const parts = (r.startsWith('/') ? r : `${dir}/${r}`).split('/');
  const out = [];
  for (const x of parts) {
    if (x === '..') out.pop();
    else if (x && x !== '.') out.push(x);
  }
  return '/' + out.join('/');
}
// GitHub's task lists, "- [x] done", as checkboxes that only show.
const tasks = (html) =>
  html.replace(/<li>(<p>)?\[([ xX])\] /g, (_, p, x) => `<li class="task">${p || ''}<input type="checkbox" disabled${x === ' ' ? '' : ' checked'}> `);
const dirOf = (p) => p.replace(/\/[^/]*$/, '') || '/';
const baseName = (p) => p.split('/').pop();

export function FileViewer() {
  const view = useApp((s) => s.fileView);
  if (!view) return null;
  return <Viewer key={`${view.path}\n${view.nonce}`} view={view} />;
}

function Viewer({ view: request }) {
  const [view, setView] = useState(request);
  const [error, setError] = useState('');
  const htmlFile = isHtml(request.path);
  const isMobile = useApp((s) => s.isMobile);
  const [text, setText] = useState(null);
  const [mode, setModeState] = useState(view.line ? 'raw' : htmlFile ? 'preview' : savedMode());
  const body = useRef(null);
  const close = useRef(null);
  const frame = useRef(null);
  const setMode = (m) => {
    setModeState(m);
    if (htmlFile) return;
    try {
      localStorage.setItem(MODE_KEY, m);
    } catch {}
  };

  useEffect(() => {
    let live = true;
    async function load() {
      let link = request;
      if (request.agentId) {
        const { links } = await api.filePaths(request.agentId, [request.path]);
        if (!live) return;
        link = links[0] && { ...links[0], machine: request.machine || null };
        if (!link) throw new Error('No such file.');
        if ((!isApp() || link.machine) && !link.space) throw new Error('Only files inside a Space’s folders can be opened from here.');
        setView(link);
        if (request.openExternally && !link.machine) {
          post('openFile', { path: link.path });
          closeFileView();
          return;
        }
      }
      const source = await fileText(link.path, link.machine);
      if (live) setText(source);
    }
    load().catch(e => { if (live) setError(e.message || 'Could not read this file.'); });
    return () => { live = false; };
  }, [request]);

  useEffect(() => {
    const previous = document.activeElement;
    close.current?.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, []);

  useEffect(() => {
    const key = (e) => {
      if (windowOpen('.fv-backdrop')) return; // Go to Chat is open over it
      if (e.key === 'Escape' || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'w')) {
        e.preventDefault();
        e.stopPropagation();
        closeFileView();
      } else if (e.metaKey && e.shiftKey && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        e.stopPropagation();
        setMode(mode === 'raw' ? 'preview' : 'raw');
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [mode]);

  const html = useMemo(() => (text == null ? '' : htmlFile ? htmlPreview(text) : tasks(md.render(text, { dir: dirOf(view.path), ids: {}, machine: view.machine }))), [text, view.path, view.machine, htmlFile]);

  // Through the relay an image is fetched as bytes, like the document.
  useEffect(() => {
    if (!RELAY_MODE || mode !== 'preview' || !body.current) return undefined;
    const urls = [];
    for (const img of body.current.querySelectorAll('img[data-path]')) {
      fileBlob(img.dataset.path, view.machine).then(
        (b) => /^image\/(png|jpeg|gif|webp|avif)$/.test(b.type) && urls.push((img.src = URL.createObjectURL(b))),
        () => {},
      );
    }
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, [html, mode]);

  // The line the link named, in Raw.
  useEffect(() => {
    if (mode === 'raw' && view.line && text != null) body.current?.querySelector(`[data-ln="${view.line}"]`)?.scrollIntoView({ block: 'center' });
  }, [mode, text, view.line]);

  const onClick = (e) => {
    const a = e.target.closest('a');
    if (!a) return;
    const href = a.getAttribute('href') || '';
    if (external(href)) return; // a new tab
    e.preventDefault();
    if (href.startsWith('#')) {
      body.current?.querySelector(`[id="${CSS.escape(decodeURIComponent(href.slice(1)))}"]`)?.scrollIntoView({ block: 'start' });
      return;
    }
    if (!href) return;
    const p = resolve(dirOf(view.path), href);
    const link = { path: p, space: view.space, code: view.code, machine: view.machine };
    openFileLink(link);
  };

  const lines = useMemo(() => (text == null ? [] : text.replace(/\n$/, '').split('\n')), [text]);
  useEffect(() => {
    if (!htmlFile || mode !== 'preview') return;
    const handle = e => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      if (e.data === 'real:preview:close') closeFileView();
      if (e.data === 'real:preview:next' || e.data === 'real:preview:back') stepInside(e.data === 'real:preview:back');
      if (e.data === 'real:preview:raw') {
        setModeState('raw');
        close.current?.focus();
      }
    };
    window.addEventListener('message', handle);
    return () => window.removeEventListener('message', handle);
  }, [htmlFile, mode]);
  const app = isApp() && !view.machine;
  return (
    <div className="modal-backdrop fv-backdrop" onMouseDown={(e) => e.target === e.currentTarget && closeFileView()}>
      <div className="fv" role="dialog" aria-modal="true" aria-label={baseName(view.path)}>
        <div className="fv-head">
          <div className="fv-title" title={view.path}>
            <span className="fv-name">{baseName(view.path)}</span>
            {!isMobile && <span className="fv-dir">{dirOf(view.path)}</span>}
          </div>
          {!error && <div className="seg fv-mode" role="tablist">
            <button type="button" role="tab" aria-selected={mode === 'preview'} className={mode === 'preview' ? 'on' : ''} onClick={() => setMode('preview')} title={isMac ? 'Preview (⇧⌘V)' : 'Preview'}>
              Preview
            </button>
            <button type="button" role="tab" aria-selected={mode === 'raw'} className={mode === 'raw' ? 'on' : ''} onClick={() => setMode('raw')} title={isMac ? 'Raw (⇧⌘V)' : 'Raw'}>
              Raw
            </button>
          </div>}
          {app && !view.agentId && (
            <button type="button" className="btn small" onClick={() => post('openFile', { path: view.path })}>
              Open
            </button>
          )}
          {view.code && !view.machine && !isMobile && hostCaps.vscode && (
            <button type="button" className="btn small" onClick={() => openInVscode(view)}>
              Open in VS Code
            </button>
          )}
          <button type="button" ref={close} className="btn small fv-close" aria-label="Close" title="Close (Esc)" onClick={closeFileView} data-back>
            Close
          </button>
        </div>
        <div className="fv-body" ref={body}>
          {error ? (
            <div className="fv-loading" role="alert"><strong>Could not open the file</strong><p>{error}</p></div>
          ) : text == null ? (
            <div className="fv-loading muted">Loading…</div>
          ) : mode === 'preview' ? (
            htmlFile ? <iframe className="fv-html" title={baseName(view.path)} ref={frame} sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={html} /> :
            <div className="fv-md" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />
          ) : (
            <pre className="fv-raw">
              {lines.map((l, i) => (
                <div key={i} data-ln={i + 1} className={view.line === i + 1 ? 'fv-line at' : 'fv-line'}>
                  <span className="fv-ln">{i + 1}</span>
                  <span className="fv-text">{l || ' '}</span>
                </div>
              ))}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
}
