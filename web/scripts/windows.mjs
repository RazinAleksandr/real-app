// The web smoke's check of a window over the page: it takes the keyboard when it opens, and Tab and Shift+Tab go
// around its own controls. In WebKit too, the engine of Real.app: buttons are not in its own Tab order, so there one
// Shift+Tab from the first field was already in the chat under the window.
import { chromium, webkit } from 'playwright';

const engines = { WebKit: webkit, Chromium: chromium };
const running = {};
const launch = (name) =>
  (running[name] ||= engines[name].launch().catch((e) => {
    throw new Error(/Executable doesn't exist/.test(e.message) ? `${name} is not installed: npx playwright install ${name.toLowerCase()}` : e.message);
  }));
export const closeEngines = async () => {
  for (const b of Object.values(running)) await b.then((x) => x.close(), () => {});
};

// Pressed without the mouse, whose own click would take the keyboard out of the chat first.
export const press = (p, button) => p.locator(button).first().evaluate((el) => el.click());
// A command of the palette; an item of a chat's menu.
export const command = (words, label) => async (p) => {
  await p.keyboard.press('Meta+k');
  await p.waitForFunction(() => document.activeElement?.matches('.pal-input'));
  await p.keyboard.type(`>${words}`);
  await p.waitForSelector(`.pal-item.sel:has-text("${label}")`);
  await p.keyboard.press('Enter');
};
export const chatMenu = (item) => async (p) => {
  await p.locator('.row-agent:has-text("atlas-evals")').first().dispatchEvent('contextmenu');
  await press(p, `.cm-item:has-text("${item}")`);
};

// Opens the window over a chat that has the keyboard (narrow: over the chat's screen), walks it both ways, closes it
// with Esc from the control after its first one. The page's own shortcuts do nothing under it. back: where the keyboard
// is then, the chat unless the window opened from somewhere else. ring: every control shows that it has the keyboard.
// keys: false for the palette, where the shortcuts work.
export async function keepsKeyboard(url, open, box, { narrow = false, back = narrow ? null : '.xterm', ring = true, keys = true } = {}) {
  for (const name of Object.keys(engines)) {
    const ctx = await (await launch(name)).newContext({ viewport: { width: narrow ? 700 : 1280, height: 820 }, colorScheme: name === 'WebKit' ? 'dark' : 'light' });
    const p = await ctx.newPage();
    p.setDefaultTimeout(5000);
    const at = () =>
      p.evaluate((b) => {
        const a = document.activeElement;
        // on a button filled with the accent (or the narrow window's tint) the ring has to differ from the fill (3:1)
        const shows = (el) => {
          const c = getComputedStyle(el);
          const rgb = (s) => s.match(/[\d.]+/g).slice(0, 3).map(Number);
          const blues = ['--accent', '--m-tint'].map((v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim());
          const filled = blues.includes(`#${rgb(c.backgroundColor).map((x) => x.toString(16).padStart(2, '0')).join('')}`) && !/, 0\)$/.test(c.backgroundColor);
          if (!filled || parseFloat(c.outlineOffset) >= 0) return true;
          const light = (s) => rgb(s).map((x) => x / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((l, x, i) => l + x * [0.2126, 0.7152, 0.0722][i], 0);
          const [hi, lo] = [light(c.outlineColor), light(c.backgroundColor)].sort((x, y) => y - x);
          return (hi + 0.05) / (lo + 0.05) >= 3;
        };
        if (a && !a.__walked) a.__walked = window.__walks = (window.__walks || 0) + 1; // the same control, whatever loads around it
        return { inside: !!a?.closest(b), n: a?.__walked, ring: !!a?.matches(':focus-visible') && shows(a), what: a?.closest('.xterm') ? 'the chat' : `${a?.tagName.toLowerCase()}.${a?.className}` };
      }, box);
    try {
      await p.goto(url);
      if (narrow) await p.click('.m-row-name:has-text("atlas-evals")');
      else {
        await p.click('.row-agent:has-text("atlas-main")'); // a second tab, for the shortcuts that go to another
        await p.click('.row-agent:has-text("atlas-evals")');
        await p.waitForFunction(() => document.activeElement?.matches('.xterm-helper-textarea'));
      }
      await open(p);
      await p.waitForSelector(box);
      await p.waitForFunction((b) => document.activeElement?.closest(b), box, { timeout: 1500 }).catch(async () => {
        throw new Error(`${name}: it opened and the keyboard was in ${(await at()).what}`);
      });
      // Once around; which controls it was on.
      const around = async (key) => {
        const seen = new Set();
        for (let times = 1, known = 0; times <= 6 || known < seen.size; times++) {
          await p.keyboard.press(key);
          let a = await at();
          if (a.what.startsWith('iframe')) a = await p.waitForTimeout(60).then(at); // the page in it passes its Tab on by a message
          if (!a.inside) throw new Error(`${name}: ${key} ×${times} went to ${a.what}`);
          if (ring && !a.ring && !a.what.startsWith('iframe')) throw new Error(`${name}: ${key} ×${times} is on ${a.what} and nothing shows it`);
          if (times > 80) throw new Error(`${name}: ${key} does not go around`);
          known = seen.has(a.n) ? known + 1 : 0;
          seen.add(a.n);
        }
        return [...seen].sort((x, y) => x - y).join();
      };
      // Both ways are the same controls; again when the window was still loading some.
      for (let up = await around('Shift+Tab'), tries = 1; ; tries++) {
        const down = await around('Tab');
        if (down === up) break;
        if (tries === 3) throw new Error(`${name}: Tab visits ${down}, Shift+Tab ${up}`);
        up = await around('Shift+Tab');
      }
      if (keys) {
        const page = () => p.evaluate(() => [...document.querySelectorAll('.tab, .palette, .new-form, .m-switcher')].map((el) => `${el.className} ${el.matches('.tab') ? el.innerText.trim() : ''}`).join('\n'));
        const was = await page();
        for (const key of narrow ? ['Meta+k'] : ['Meta+1', 'Meta+2', 'Meta+Shift+BracketRight', 'Meta+Shift+KeyI', 'Meta+k', 'Meta+n', 'Meta+w']) {
          await p.keyboard.press(key);
          await p.waitForTimeout(30);
          const a = await at();
          if (!a.inside) throw new Error(`${name}: ${key} put the keyboard in ${a.what}`);
          if ((await page()) !== was) throw new Error(`${name}: ${key} changed the page under it`);
        }
      }
      await p.keyboard.press('Tab');
      await p.keyboard.press('Escape');
      await p.waitForSelector(box, { state: 'detached', timeout: 1500 }).catch(() => { throw new Error(`${name}: Esc did not close it`); });
      if (back && !(await p.evaluate((b) => !!document.activeElement?.closest(b), back))) throw new Error(`${name}: after Esc the keyboard was in ${(await at()).what}`);
    } finally {
      await ctx.close();
    }
  }
}
