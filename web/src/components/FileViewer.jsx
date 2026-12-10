// A Markdown file from a chat's link, read-only: Preview (rendered, as in VS Code) or Raw (the text with line
// numbers). ⇧⌘V switches, Esc closes. Real never edits it; Open and Open in VS Code hand it to the Mac's apps.
import { useEffect, useMemo, useRef, useState } from 'react';
import MarkdownIt from 'markdown-it';
import { useApp, setState, errorToast } from '../state.js';
import { fileText, fileUrl, fileBlob, RELAY_MODE, isFixtures } from '../api.js';
import { isApp, post } from '../app.js';
import { openInVscode, openFileLink, isMarkdown } from '../filelinks.js';
import Icon from '../icons.jsx';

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
    tokens[i].attrSet('src', RELAY_MODE || isFixtures() ? '' : fileUrl(p));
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

function Viewer({ view }) {
  const isMobile = useApp((s) => s.isMobile);
  const [text, setText] = useState(null);
  const [mode, setModeState] = useState(view.line ? 'raw' : savedMode());
  const body = useRef(null);
  const setMode = (m) => {
    setModeState(m);
    try {
      localStorage.setItem(MODE_KEY, m);
    } catch {}
  };

  useEffect(() => {
    let live = true;
    fileText(view.path).then(
      (t) => live && setText(t),
      (e) => {
        if (!live) return;
        errorToast(e, 'Could not open the file');
        closeFileView();
      },
    );
    return () => {
      live = false;
    };
  }, [view.path]);

  useEffect(() => {
    const key = (e) => {
      if (e.key === 'Escape') {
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

  const html = useMemo(() => (text == null ? '' : tasks(md.render(text, { dir: dirOf(view.path), ids: {} }))), [text, view.path]);

  // Through the relay an image is fetched as bytes, like the document.
  useEffect(() => {
    if (!RELAY_MODE || mode !== 'preview' || !body.current) return undefined;
    const urls = [];
    for (const img of body.current.querySelectorAll('img[data-path]')) {
      fileBlob(img.dataset.path).then(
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
    const link = { path: p, space: view.space, code: view.code };
    if (isMarkdown(p)) setState({ fileView: { ...link, nonce: Date.now() } });
    else openFileLink(link);
  };

  const lines = useMemo(() => (text == null ? [] : text.replace(/\n$/, '').split('\n')), [text]);
  const app = isApp();
  return (
    <div className="modal-backdrop fv-backdrop" onMouseDown={(e) => e.target === e.currentTarget && closeFileView()}>
      <div className="fv" role="dialog" aria-label={baseName(view.path)}>
        <div className="fv-head">
          <div className="fv-title" title={view.path}>
            <span className="fv-name">{baseName(view.path)}</span>
            {!isMobile && <span className="fv-dir">{dirOf(view.path)}</span>}
          </div>
          <div className="seg fv-mode" role="tablist">
            <button type="button" role="tab" aria-selected={mode === 'preview'} className={mode === 'preview' ? 'on' : ''} onClick={() => setMode('preview')} title="Preview (⇧⌘V)">
              Preview
            </button>
            <button type="button" role="tab" aria-selected={mode === 'raw'} className={mode === 'raw' ? 'on' : ''} onClick={() => setMode('raw')} title="Raw (⇧⌘V)">
              Raw
            </button>
          </div>
          {app && (
            <button type="button" className="btn small" onClick={() => post('openFile', { path: view.path })}>
              Open
            </button>
          )}
          {view.code && !isMobile && (
            <button type="button" className="btn small" onClick={() => openInVscode(view)}>
              Open in VS Code
            </button>
          )}
          <button type="button" className="icon-btn fv-close" aria-label="Close" title="Close (Esc)" onClick={closeFileView}>
            <Icon name="close" size={14} />
          </button>
        </div>
        <div className="fv-body" ref={body}>
          {text == null ? (
            <div className="fv-loading muted">Loading…</div>
          ) : mode === 'preview' ? (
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
