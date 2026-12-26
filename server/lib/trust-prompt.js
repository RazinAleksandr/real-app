// Claude Code's folder trust prompt, read from the terminal: is it on screen, and how to reach its "Yes" option.
// The wording changes between versions ("Trust this folder?", and since 2.1.353 "Trust this repository?" in a
// folder inside a git repository), so the options are found by their text, not by their place in the list.
import { stripAnsi } from './util.js';

// An option line of the prompt: an optional pointer (❯ on the chosen one), an optional number, then Yes or No.
const OPTION = /^([❯›>]\s*)?(\d+[.)]\s*)?(yes|no)\b/i;
// The option that trusts: "Yes, I trust this folder", "Yes, I trust this repository", or an older "Yes, proceed".
const YES = /^yes\b.*\b(trust|proceed)\b/i;

// `output`: what the PTY printed so far. Returns null when no trust prompt is on screen, else
// { moves }: arrow presses from the chosen option to the trusting one (positive: Down, negative: Up).
export function trustPromptChoice(output) {
  const lines = stripAnsi(output).split('\n').map((l) => l.replace(/\s+/g, ' ').trim());
  // The last option list on screen: a run of option lines (blank lines between them allowed).
  let end = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (OPTION.test(lines[i])) { end = i; break; }
  if (end < 0) return null;
  const options = [];
  let start = end;
  for (let i = end; i >= 0; i--) {
    if (OPTION.test(lines[i])) { options.unshift(lines[i]); start = i; } else if (lines[i]) break;
  }
  const bare = options.map((l) => l.replace(OPTION, (m, ptr, num, word) => word));
  const yes = bare.findIndex((l) => YES.test(l));
  // A "Yes" alone is not enough: the prompt above the options asks about trust.
  if (yes < 0 || !/\btrust\b/i.test(lines.slice(0, start).join(' '))) return null;
  const chosen = Math.max(0, options.findIndex((l) => /^[❯›>]/.test(l)));
  return { moves: yes - chosen };
}
