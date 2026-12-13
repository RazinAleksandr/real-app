// The transcript and its excerpts share Markdown styling. Only transcript file paths get file actions.
import { memo, useEffect, useMemo, useRef } from 'react';
import { linkifyElement, onFileLinkEvent } from '../filelinks.js';
import { messageHtml, messagePreview } from '../markdown.js';

export function Markdown({ text, agentId, className = '' }) {
  const ref = useRef(null);
  const html = useMemo(() => messageHtml(text || '', !agentId), [text, agentId]);
  useEffect(() => {
    if (agentId && ref.current) linkifyElement(ref.current, agentId);
  }, [html, agentId]);
  return <div className={`c-md ${className}`} ref={ref} onClick={onFileLinkEvent} onContextMenu={onFileLinkEvent} dangerouslySetInnerHTML={{ __html: html }} />;
}

export const MessagePreview = memo(function MessagePreview({ text }) {
  return <span dangerouslySetInnerHTML={{ __html: messagePreview(text) }} />;
});
