#!/usr/bin/env node
// Google Play takes native code only when it loads on phones with 16 KB memory pages: every LOAD segment of each 64-bit
// library in the .apk or .aab must be aligned to 16 KB or more.
//   node scripts/check-16k.mjs <file.apk|file.aab>…
import { execFileSync } from 'node:child_process';

let bad = 0;
for (const file of process.argv.slice(2)) {
  const libs = execFileSync('unzip', ['-Z1', file]).toString().split('\n').filter((n) => /(arm64-v8a|x86_64)\/.*\.so$/.test(n));
  for (const lib of libs) {
    const b = execFileSync('unzip', ['-p', file, lib], { maxBuffer: 1 << 28 });
    const [at, size, count] = [Number(b.readBigUInt64LE(32)), b.readUInt16LE(54), b.readUInt16LE(56)];
    const aligns = Array.from({ length: count }, (_, i) => at + i * size).filter((o) => b.readUInt32LE(o) === 1).map((o) => Number(b.readBigUInt64LE(o + 48)));
    if (Math.min(...aligns) >= 16384) continue;
    bad++;
    console.error(`${file}: ${lib} is aligned to ${Math.min(...aligns)} bytes, not 16384`);
  }
  console.log(`${file}: ${libs.length} 64-bit libraries checked for 16 KB pages`);
}
process.exit(bad ? 1 : 0);
