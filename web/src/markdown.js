// Message Markdown for transcripts, chat details and compact previews.
import MarkdownIt from 'markdown-it';

const md = new MarkdownIt({ html: false, linkify: true, breaks: true });
md.linkify.set({ fuzzyLink: false, fuzzyEmail: false }); // README.md and main.py are file names.
md.renderer.rules.link_open = (tokens, i, opts, env, renderer) => {
  if (env.compact) return '';
  tokens[i].attrSet('target', '_blank');
  tokens[i].attrSet('rel', 'noopener noreferrer');
  return renderer.renderToken(tokens, i, opts);
};
md.renderer.rules.link_close = (_tokens, _i, _opts, env) => (env.compact ? '' : '</a>');

const renderImage = md.renderer.rules.image;
md.renderer.rules.image = (tokens, i, opts, env, renderer) =>
  env.excerpt ? renderer.renderInline(tokens[i].children, opts, env) : renderImage(tokens, i, opts, env, renderer);

export function messageHtml(text, excerpt) {
  return md.render(String(text || ''), { excerpt });
}

function inlineText(tokens) {
  return tokens.map((t) => {
    if (t.children) return inlineText(t.children);
    if (t.type === 'softbreak' || t.type === 'hardbreak') return ' ';
    return t.content;
  }).join('');
}

// Buttons and short labels keep one text flow. A link contributes its label so the whole row opens the chat.
export function messagePreview(text, { plain = false } = {}) {
  if (!text) return '';
  const parts = [];
  const env = { compact: true, excerpt: true };
  for (const token of md.parse(String(text), env)) {
    if (token.type === 'inline') {
      parts.push(plain ? inlineText(token.children) : md.renderer.renderInline(token.children, md.options, env));
    } else if (token.type === 'fence' || token.type === 'code_block') {
      const code = token.content.trimEnd();
      parts.push(plain ? code : `<code>${md.utils.escapeHtml(code)}</code>`);
    }
  }
  return parts.join(' ');
}
