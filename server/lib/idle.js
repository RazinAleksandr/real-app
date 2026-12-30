// Is someone at this computer? Phone notifications wait until nobody has touched its keyboard or mouse for 2 minutes.
// When the time cannot be read, nobody is there: a notification too many is better than a missed one.
import { run } from './util.js';

const AWAY_AFTER = 120; // seconds

// GetLastInputInfo tells when this Windows session last had input, in the milliseconds of Environment.TickCount; both
// wrap around after 49.7 days, and so does the unsigned difference.
const WINDOWS_IDLE = `$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class RealIdle {
  struct Info { public uint size; public uint time; }
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref Info info);
  public static string Ms() {
    var info = new Info { size = 8 };
    return GetLastInputInfo(ref info) ? unchecked((uint)Environment.TickCount - info.time).ToString() : "unknown";
  }
}
'@
'idle-ms=' + [RealIdle]::Ms()`;

// Seconds since the last keyboard or mouse input; Infinity when unknown (Linux too).
export async function idleSeconds({ platform = process.platform, exec = run } = {}) {
  try {
    if (platform === 'darwin') {
      const { stdout } = await exec('ioreg', ['-c', 'IOHIDSystem', '-d', '4', '-r', '-k', 'HIDIdleTime'], { timeout: 3000 });
      const m = /"HIDIdleTime" = (\d+)/.exec(stdout);
      return m ? Number(m[1]) / 1e9 : Infinity;
    }
    if (platform === 'win32') {
      const { stdout } = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_IDLE], { timeout: 8000 });
      const m = /^idle-ms=(\d+)\s*$/m.exec(stdout);
      return m ? Number(m[1]) / 1000 : Infinity;
    }
  } catch { /* unknown */ }
  return Infinity;
}

export const someoneHere = async (opts) => (await idleSeconds(opts)) < AWAY_AFTER;
