// Symbols of the agents' terminals that Android's fonts lack: ⏺ and ✳ come out as coloured emoji, ⏵ ⏸ ⏹ ⏴ as empty
// boxes. They are swapped for the nearest symbols Android draws as text. Each pair has the same width in the terminal
// and the same length in UTF-8 (three bytes), so bytes are swapped in place.

const SWAP = { '⏺': '●', '✳': '✱', '⏵': '▶', '⏴': '◀', '⏸': '‖', '⏹': '■' };
const onAndroid = typeof navigator !== 'undefined' && /Android/.test(navigator.userAgent || '');
const enc = new TextEncoder();
const BYTES = new Map(Object.entries(SWAP).map(([a, b]) => [String(enc.encode(a)), enc.encode(b)]));

// A swapper for one terminal's output (text or bytes), which keeps the start of a symbol cut between two messages.
export function glyphSwapper(on = onAndroid) {
  if (!on) return (d) => (typeof d === 'string' ? d : new Uint8Array(d));
  let kept = [];
  return (d) => {
    if (typeof d === 'string') return d.replace(/[⏺✳⏵⏴⏸⏹]/g, (c) => SWAP[c]);
    const bytes = new Uint8Array(kept.length + d.byteLength);
    bytes.set(kept);
    bytes.set(new Uint8Array(d), kept.length);
    let end = bytes.length;
    // every one of them starts with 0xE2: hold back one that is not whole yet
    if (bytes[end - 1] === 0xe2) end -= 1;
    else if (end > 1 && bytes[end - 2] === 0xe2) end -= 2;
    kept = [...bytes.slice(end)];
    for (let i = 0; i + 2 < end; i++) {
      if (bytes[i] !== 0xe2) continue;
      const to = BYTES.get(`${bytes[i]},${bytes[i + 1]},${bytes[i + 2]}`);
      if (to) bytes.set(to, i);
    }
    return bytes.slice(0, end);
  };
}
