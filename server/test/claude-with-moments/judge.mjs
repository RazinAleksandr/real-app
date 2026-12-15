// The stand-in for the proactive layer's model (see ./claude): reads the prompt of lib/brain.js and answers as
// `claude -p --output-format json` does, with moments about the chats in it that are not working. The drafts ask an agent
// for nothing but a word.
let prompt = '';
for await (const d of process.stdin) prompt += d;

const allowed = (prompt.match(/Kinds allowed in this Space now: ([^.]+)\./)?.[1] || '').split(', ');
const only = process.env.MOMENTS_KIND;
const names = (process.env.MOMENTS_CHATS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
const recent = prompt.slice(prompt.lastIndexOf('YOUR RECENT MOMENTS'));
const chats = [...prompt.matchAll(/^### chat (\S+) \| (.*?) \| project: (.*?) \| (.*?) \|.*$/gm)]
  .map(([head, id, name, , flags]) => ({ id, name, flags, reply: prompt.slice(prompt.indexOf(head)).match(/agent's last reply \(end\): (.*)/)?.[1] || '' }))
  .filter((c) => !c.flags.includes('working') && (!names.length || names.some((n) => c.name.toLowerCase().includes(n))));

const TEXT = {
  unfinished: ['Finish the test', 'A test moment: the chat stopped before it was done.', 'This is a test of Real. Change nothing and answer with one word: OK.'],
  next_step: ['Take the next step', 'A test moment: the work is done and this follows from it.', 'This is a test of Real. Change nothing and answer with one word: NEXT.'],
  owed: ['Answer the test question', 'A test moment: the chat waits for a word from you.', 'About the test of Real: …'],
};
const kinds = Object.keys(TEXT).filter((k) => allowed.includes(k) && (!only || k === only));
const moments = [];
for (const c of chats) {
  if (moments.length === 2) break;
  const kind = kinds.find((k) => !recent.includes(`${k} "${TEXT[k][0]} in ${c.name}`.slice(0, k.length + 57)));
  if (!kind) continue;
  const [title, why, draft] = TEXT[kind];
  moments.push({ kind, chat: c.id, project: null, title: `${title} in ${c.name}`, why, evidence: c.reply.slice(0, 120) || 'The chat has no reply yet.', draft, confidence: 0.6 });
}
if (allowed.includes('idea') && (!only || only === 'idea')) {
  const n = (recent.match(/idea "/g) || []).length + 1;
  moments.push({ kind: 'idea', chat: null, project: null, title: `Start a test chat, number ${n}`, why: 'A test moment: an idea opens New chat.', evidence: 'A test of Real.', draft: 'This is a test of Real. Change nothing and answer with one word: IDEA.', confidence: 0.4 });
}
const out = { moments, silent_reason: moments.length ? '' : 'Every chat here has had each kind of test moment, or none is free.' };
console.log(JSON.stringify({ structured_output: out, total_cost_usd: 0, duration_ms: 1, modelUsage: { 'stand-in': {} } }));
