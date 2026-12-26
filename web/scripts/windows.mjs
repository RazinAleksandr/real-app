// The web smoke's check of a window over the page: it takes the keyboard when it opens, and Tab and Shift+Tab go
// around its own controls. In WebKit too, the engine of Real.app: buttons are not in its own Tab order, so there one
// Shift+Tab from the first field was already in the chat under the window.
import { chromium, webkit } from 'playwright';

const engines = { WebKit: webkit, Chromium: chromium };
const PHONE = { isMobile: true, hasTouch: true }; // the phone's page (Mobile.jsx), with a keyboard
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

// Opens the window over a chat that has the keyboard (narrow: the mobile layout in a narrow window; phone: the phone's page with a keyboard), walks it both ways, closes it
// with Esc from the control after its first one. The page's own shortcuts do nothing under it. back: where the keyboard
// is then, the chat unless the window opened from somewhere else. ring: every control shows that it has the keyboard.
// keys: false for the palette, where the shortcuts work; closes: ⌘W closes the window itself (a file). goTo: a screen of the phone's page, where ⌘K opens Go to Chat.
export async function keepsKeyboard(url, open, box, { narrow = false, phone = false, back = narrow || phone ? null : '.xterm', ring = true, keys = true, goTo = false, closes = false } = {}) {
  for (const name of Object.keys(engines)) {
    const ctx = await (await launch(name)).newContext({ viewport: { width: narrow || phone ? 700 : 1280, height: 820 }, colorScheme: name === 'WebKit' ? 'dark' : 'light', ...(phone ? PHONE : {}) });
    const p = await ctx.newPage();
    p.setDefaultTimeout(5000);
    const at = () =>
      p.evaluate((b) => {
        const a = document.activeElement;
        // on a button filled with the accent (or the phone's tint) the ring has to differ from the fill (3:1)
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
      if (narrow || phone) await p.click('.m-row-name:has-text("atlas-evals")');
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
      if (goTo) {
        await p.keyboard.press('Meta+k');
        await p.waitForSelector('.m-switcher', { timeout: 1500 }).catch(() => { throw new Error(`${name}: ⌘K did not open Go to Chat`); });
        await p.waitForFunction(() => document.activeElement?.closest('.m-switcher'), null, { timeout: 1500 }).catch(() => {});
        const on = await p.evaluate(() => [document.activeElement, document.elementFromPoint(innerWidth / 2, innerHeight / 2)].map((el) => !!el?.closest('.m-switcher')));
        if (!on[0] || !on[1]) throw new Error(`${name}: Go to Chat ${on[1] ? 'has no keyboard' : 'is under it'}`);
        await p.keyboard.press('Escape');
        await p.waitForSelector('.m-switcher', { state: 'detached', timeout: 1500 }).catch(() => { throw new Error(`${name}: Esc did not close Go to Chat`); });
        const a = (await p.locator(box).count()) ? await at() : { what: 'the page: Esc closed both' };
        if (!a.inside) throw new Error(`${name}: after Go to Chat the keyboard was in ${a.what}`);
      } else if (keys) {
        const page = () => p.evaluate(() => [...document.querySelectorAll('.tab, .palette, .new-form, .m-switcher')].map((el) => `${el.className} ${el.matches('.tab') ? el.innerText.trim() : ''}`).join('\n'));
        const was = await page();
        for (const key of phone ? ['Meta+k'] : ['Meta+1', 'Meta+2', 'Meta+Shift+BracketRight', 'Meta+Shift+KeyI', 'Meta+k', 'Meta+n', ...(closes ? [] : ['Meta+w'])]) {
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

// The phone's page: ⌘K over a note being written, or a file, a chat picked in Go to Chat. The chat shows, the note is in
// the list. A failure names the engine and the step, with a picture of the page when SMOKE_SHOTS is set.
export async function picksOverNote(url) {
  const toJournal = async (p) => {
    const button = p.locator('.m-journal-btn, [data-tab="journal"]');
    for (let i = 0; i < 3 && !(await button.count()); i++) {
      await p.click('.m-top .m-back[aria-label="Back"]');
      await p.waitForTimeout(100);
    }
    await button.first().click();
  };
  for (const name of Object.keys(engines)) {
    const ctx = await (await launch(name)).newContext({ viewport: { width: 700, height: 820 }, ...PHONE });
    const p = await ctx.newPage();
    p.setDefaultTimeout(6000);
    let at = 'open the page';
    try {
      await p.goto(url);
      await p.waitForSelector('.m-row-name');
      at = 'a new note in AJournal';
      await toJournal(p);
      await p.locator('.m-journal button[aria-label="New Note"]').first().click();
      await p.waitForSelector('.jn-sheet');
      at = '⌘K over the note';
      await p.keyboard.type('Ask about the cache');
      await p.keyboard.press('Meta+k');
      await p.waitForFunction(() => document.activeElement?.closest('.m-switcher'));
      at = 'atlas-main in Go to Chat';
      await p.keyboard.type('atlas-main');
      await p.waitForFunction(() => document.querySelector('.m-switcher .m-row-name')?.innerText.includes('atlas-main'));
      at = 'Enter: Go to Chat closes';
      await p.keyboard.press('Enter');
      await p.waitForSelector('.m-switcher', { state: 'detached' });
      await p.waitForFunction(() => !document.querySelector('.jn-sheet'), null, { timeout: 1500 }).catch(() => { throw new Error('the chat opened under the note'); });
      const title = await p.locator('.m-top').first().innerText();
      if (!title.includes('atlas-main')) throw new Error(`the screen shows ${title}`);
      at = 'the note in AJournal';
      await toJournal(p);
      await p.waitForSelector('.m-journal :text("Ask about the cache")').catch(() => { throw new Error('the note lost its words'); });
      // over a file, with the mouse: Enter would press the file's own Close as the keyboard goes back to it
      at = 'atlas-evals opens';
      await p.goto(url);
      await p.click('.m-row-name:has-text("atlas-evals")');
      const seg = p.locator('.m-seg-btn:has-text("Chat")');
      await p.waitForSelector('.m-seg-btn, .c-md');
      at = 'README.md opens from its Chat view';
      if (await seg.count()) await seg.click();
      await p.click('.c-md a.file-link:text-is("README.md")');
      await p.waitForSelector('.fv');
      at = '⌘K over the file';
      await p.keyboard.press('Meta+k');
      await p.waitForFunction(() => document.activeElement?.closest('.m-switcher'));
      await p.keyboard.type('atlas-main');
      await p.click('.m-switcher .m-row-name:has-text("atlas-main")');
      await p.waitForFunction(() => !document.querySelector('.fv'), null, { timeout: 1500 }).catch(() => { throw new Error('the chat opened under the file'); });
    } catch (e) {
      if (process.env.SMOKE_SHOTS) await p.screenshot({ path: `${process.env.SMOKE_SHOTS}/picks-over-note-${name}.png` }).catch(() => {});
      throw new Error(`${name}: ${at}: ${e.message.split('\n')[0]}`);
    } finally {
      await ctx.close();
    }
  }
}

// Keys typed with no wait after a command that shows another tab reach its terminal, the first one too.
export async function typesAfterTabKeys(url) {
  for (const name of Object.keys(engines)) {
    const ctx = await (await launch(name)).newContext({ viewport: { width: 1280, height: 820 } });
    const p = await ctx.newPage();
    p.setDefaultTimeout(6000);
    const shown = () => p.locator('.tab.active').first().innerText().then((t) => t.trim().split('\n')[0]);
    try {
      await p.goto(url);
      for (const chat of ['atlas-main', 'atlas-evals', 'aiops-mcp-tools']) {
        await p.click(`.row-agent:has-text("${chat}")`);
        await p.waitForFunction(() => document.activeElement?.matches('.xterm-helper-textarea') && !document.querySelector('.term-status'));
      }
      // a busy page runs its timers late, after the keys that are waiting
      await p.evaluate(() => { const st = window.setTimeout; window.setTimeout = (f, ms, ...a) => st(f, ms || 200, ...a); });
      const first = await p.locator('.tab').evaluateAll((l) => l.findIndex((t) => t.innerText.includes('atlas-main')) + 1);
      for (const key of [`Meta+${first}`, 'Meta+Shift+BracketRight', 'Meta+Shift+BracketLeft', 'Meta+w']) {
        await p.waitForTimeout(300);
        const was = await shown();
        await p.evaluate(() => (globalThis.__orbitFakeKills = []));
        await p.keyboard.press(key);
        await p.keyboard.type('keys');
        await p.keyboard.press('Control+KeyU');
        await p.waitForTimeout(60);
        const [now, got] = [await shown(), await p.evaluate(() => globalThis.__orbitFakeKills.map((k) => `${k.agent}:${k.text}`).join())];
        if (now === was || got !== `${now}:keys`) throw new Error(`${name}: ${key} from ${was} to ${now}: the keys went to ${got || 'nowhere'}`);
      }
    } finally {
      await ctx.close();
    }
  }
}
