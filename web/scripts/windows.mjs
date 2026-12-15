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
// with Esc. back: where the keyboard is then, the chat unless the window opened from somewhere else.
export async function keepsKeyboard(url, open, box, { narrow = false, back = narrow ? null : '.xterm' } = {}) {
  for (const name of Object.keys(engines)) {
    const ctx = await (await launch(name)).newContext({ viewport: { width: narrow ? 700 : 1280, height: 820 } });
    const p = await ctx.newPage();
    p.setDefaultTimeout(5000);
    const at = () =>
      p.evaluate((b) => {
        const a = document.activeElement;
        const all = [...document.querySelectorAll(`${b} *`)];
        return { inside: !!a?.closest(b), n: all.indexOf(a), what: a?.closest('.xterm') ? 'the chat' : `${a?.tagName.toLowerCase()}.${a?.className}` };
      }, box);
    try {
      await p.goto(url);
      if (narrow) await p.click('.m-row-name:has-text("atlas-evals")');
      else {
        await p.click('.row-agent:has-text("atlas-evals")');
        await p.waitForFunction(() => document.activeElement?.matches('.xterm-helper-textarea'));
      }
      await open(p);
      await p.waitForSelector(box);
      await p.waitForFunction((b) => document.activeElement?.closest(b), box, { timeout: 1500 }).catch(async () => {
        throw new Error(`${name}: it opened and the keyboard was in ${(await at()).what}`);
      });
      const seen = {};
      for (const key of ['Shift+Tab', 'Tab']) {
        seen[key] = new Set();
        let times = 0;
        // until it has gone around, and a few more
        for (let first = null, left = 60; left; left--) {
          await p.keyboard.press(key);
          times++;
          let a = await at();
          if (a.what.startsWith('iframe')) a = await p.waitForTimeout(60).then(at); // the page in it passes its Tab on by a message
          if (!a.inside) throw new Error(`${name}: ${key} ×${times} went to ${a.what}`);
          seen[key].add(a.n);
          if (first === null) first = a.n;
          else if (a.n === first && times > 6) break;
          if (left === 1) throw new Error(`${name}: ${key} does not go around`);
        }
      }
      const [up, down] = Object.values(seen).map((s) => [...s].sort((a, b) => a - b).join());
      if (up !== down) throw new Error(`${name}: Tab visits ${down}, Shift+Tab ${up}`);
      await p.keyboard.press('Escape');
      await p.waitForSelector(box, { state: 'detached' });
      if (back && !(await p.evaluate((b) => !!document.activeElement?.closest(b), back))) throw new Error(`${name}: after Esc the keyboard was in ${(await at()).what}`);
    } finally {
      await ctx.close();
    }
  }
}
