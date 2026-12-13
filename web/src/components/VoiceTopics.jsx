// Review the transcript and turn selected passages into independent Journal entries.
import { useState } from 'react';
import Icon from '../icons.jsx';
import { api } from '../api.js';
import { closeNoteSheet, upsertNote } from '../state.js';

const time = (s) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
export const voiceRange = ({ start, end }) => time(start) + '–' + time(end);

export function recordingProgress(voice) {
  if (voice?.status === 'queued') return 'Waiting to transcribe…';
  if (voice?.status === 'publishing') return 'Saving entries…';
  if (voice?.stage === 'placing') return 'Choosing project…';
  if (voice?.stage === 'matching') return 'Matching files…';
  if (voice?.passages?.length) return 'Finding topics…';
  return voice?.provider ? 'Transcribing · ' + voice.provider : 'Transcribing…';
}

export function VoiceTopics({ note, file }) {
  const [choices, setChoices] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const voice = file.voice;
  const passages = voice?.passages || [];
  const remaining = (voice?.entries || []).filter((e) => !e.saved);
  const available = note.attachments.filter((a) => a.kind !== 'audio').map((a) => a.name);
  const pending = choices?.filter((e) => remaining.some((r) => r.id === e.id)) || [];
  const selected = pending.filter((e) => e.keep);
  const update = (id, patch) => setChoices((list) => list.map((e) => e.id === id ? { ...e, ...patch } : e));
  async function submit(entries) {
    setBusy(true);
    setError('');
    try {
      const result = await api.voiceTopics(note.id, { name: file.name, entries });
      upsertNote(result);
      setChoices(null);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  return <section className="jn-voice-topics" aria-label={'Topics for ' + file.name}
    onKeyDown={(e) => { if (choices && (e.key === 'Escape' || e.key === 'Enter' && (e.metaKey || e.ctrlKey))) e.stopPropagation(); }}>
    {passages.length > 0 && <details><summary>Transcript</summary><p>{passages.map((s) => s.text).join(' ')}</p></details>}
    {(!voice || voice.status === 'error') && <>
      {voice?.error && <p role="status">{voice.error}</p>}
      <button className="btn small" disabled={busy} onClick={() => submit(undefined)}>{voice ? 'Retry processing' : 'Transcribe recording'}</button>
    </>}
    {['queued', 'processing', 'publishing'].includes(voice?.status) && <span role="status">{recordingProgress(voice)}</span>}
    {voice?.automatic && ['queued', 'processing', 'publishing'].includes(voice.status) &&
      <button type="button" className="btn small jn-cancel-dictation" title="Cancel idea creation" aria-label="Cancel idea creation" disabled={busy}
        onClick={async () => {
          setBusy(true);
          try { await api.cancelDictation(note.id); closeNoteSheet(); }
          catch (e) { setError(e.message); }
          finally { setBusy(false); }
        }}><Icon name="stop" size={16} /></button>}
    {voice?.status === 'ready' && !choices && (remaining.length ?
      <button className="btn small" onClick={() => setChoices(remaining.map((e) => ({ ...e, keep: true, selectedProjectFiles: [] })))}>
        {remaining.length === 1 ? 'Review 1 topic' : 'Split into ' + remaining.length + ' topics'}
      </button> : <span>Topic entries saved</span>)}
    {choices && <div className="jn-topic-review">
      {pending.map((e) => <fieldset key={e.id} disabled={busy}>
        <legend><label><input type="checkbox" checked={e.keep} onChange={(v) => update(e.id, { keep: v.target.checked })} /> {voiceRange({start: passages[e.first].start, end: passages[e.last].end})}</label></legend>
        <blockquote>{passages.slice(e.first, e.last + 1).map((s) => s.text).join(' ')}</blockquote>
        <label>Headline<input value={e.title} maxLength={500} onChange={(v) => update(e.id, { title: v.target.value })} /></label>
        <label>Topic<input value={e.topic} maxLength={200} onChange={(v) => update(e.id, { topic: v.target.value })} /></label>
        <label>Entry text<textarea rows={3} value={e.text} maxLength={100000} onChange={(v) => update(e.id, { text: v.target.value })} /></label>
        {available.map((name) => <label key={name}><input type="checkbox" checked={e.files.includes(name)}
          onChange={(v) => update(e.id, { files: v.target.checked ? [...e.files, name] : e.files.filter((n) => n !== name) })} /> {name}</label>)}
        {e.projectFiles?.length > 0 && <div className="jn-project-files"><strong>Suggested project files</strong>
          {e.projectFiles.map((name) => <label key={name}><input type="checkbox" checked={e.selectedProjectFiles.includes(name)}
            onChange={(v) => update(e.id, { selectedProjectFiles: v.target.checked ? [...e.selectedProjectFiles, name] : e.selectedProjectFiles.filter((n) => n !== name) })} /> {name}</label>)}</div>}
      </fieldset>)}
      <div className="jn-entry-actions"><button className="btn small" disabled={busy} onClick={() => setChoices(null)}>Cancel</button>
        <button className="btn primary" disabled={busy || !selected.length || selected.some((e) => !e.title.trim() || !e.topic.trim() || !e.text.trim())}
          onClick={() => submit(selected.map(({id, title, topic, text, files, selectedProjectFiles}) => ({id, title, topic, text, selectedProjectFiles, files: files.filter((n) => available.includes(n))})))}>
          {busy ? 'Saving…' : 'Save ' + selected.length + (selected.length === 1 ? ' entry' : ' entries')}</button></div>
    </div>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
