// Records the product tour on a tablet-sized window, then frames it as a tablet video.
//
//   npm run build && npm run demo -- --fresh     (in one terminal)
//   node scripts/record-demo.cjs                  (in another; needs Playwright + ffmpeg)
//
// Output (git-ignored): demo-video/card-shop-hq-demo.mp4, the raw recording, and screenshots.
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'demo-video');
const RAW = path.join(OUT, 'raw');
const SHOTS = path.join(OUT, 'screens');
const BASE = process.env.DEMO_URL || 'http://localhost:3000';
const VIEW = { width: 1180, height: 820 }; // iPad Air, landscape
fs.rmSync(OUT, { recursive: true, force: true });
for (const d of [OUT, RAW, SHOTS]) fs.mkdirSync(d, { recursive: true });

// A visible pointer + tap ripple (videos don't show the real mouse).
const CURSOR = `
(() => {
  if (window.__cursor) return; window.__cursor = true;
  const add = () => {
    const c = document.createElement('div');
    c.id = '__demo_cursor';
    c.style.cssText = 'position:fixed;left:-50px;top:-50px;width:26px;height:26px;margin:-13px 0 0 -13px;border-radius:50%;background:rgba(17,24,39,.35);border:3px solid #fff;box-shadow:0 2px 10px rgba(0,0,0,.35);z-index:2147483647;pointer-events:none;transition:transform .12s';
    document.body.appendChild(c);
    addEventListener('mousemove', (e) => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px'; }, true);
    addEventListener('mousedown', (e) => {
      c.style.transform = 'scale(.75)';
      const r = document.createElement('div');
      r.style.cssText = 'position:fixed;left:' + e.clientX + 'px;top:' + e.clientY + 'px;width:12px;height:12px;margin:-6px 0 0 -6px;border-radius:50%;border:3px solid rgba(124,58,237,.9);z-index:2147483646;pointer-events:none;transition:all .5s ease-out;opacity:1';
      document.body.appendChild(r);
      requestAnimationFrame(() => { r.style.width = r.style.height = '64px'; r.style.margin = '-32px 0 0 -32px'; r.style.opacity = '0'; });
      setTimeout(() => r.remove(), 600);
    }, true);
    addEventListener('mouseup', () => { c.style.transform = ''; }, true);
  };
  if (document.body) add(); else addEventListener('DOMContentLoaded', add);
})();`;

const chapters = []; // { t, title, sub }
let t0 = 0;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } : undefined;
  const browser = await chromium.launch({ proxy });

  // Props: a photo of a binder page (real card images on a desk), and a shop logo.
  const prop = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  const img = (id) => `https://assets.tcgdex.net/en/sv/sv03.5/${id}/high.webp`;
  await prop.setContent(`<body style="margin:0;height:100vh;background:radial-gradient(circle at 30% 20%,#8d6e52,#5b4330);display:flex;align-items:center;justify-content:center">
    <div style="display:grid;grid-template-columns:repeat(2,250px);gap:26px;padding:34px;background:#1f2937;border-radius:18px;box-shadow:0 30px 60px rgba(0,0,0,.5);transform:rotate(-2deg)">
      ${[img(168), img(170), img(166), 'https://assets.tcgdex.net/en/sv/sv02/254/high.webp'].map((s) => `<img src="${s}" style="width:250px;border-radius:12px;box-shadow:0 6px 14px rgba(0,0,0,.45)">`).join('')}
    </div></body>`);
  await prop.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 30000 });
  const binderPhoto = path.join(RAW, 'binder-page.jpg');
  await prop.screenshot({ path: binderPhoto, type: 'jpeg', quality: 88 });
  await prop.setViewportSize({ width: 600, height: 600 });
  await prop.setContent('<body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#7c3aed,#ec4899);font:900 300px system-ui">⚡</body>');
  const logo = path.join(RAW, 'logo.jpg');
  await prop.screenshot({ path: logo, type: 'jpeg', quality: 90 });
  await prop.close();

  // Sign in off camera.
  const pre = await browser.newContext({ viewport: VIEW, timezoneId: 'America/Los_Angeles' });
  const pp = await pre.newPage();
  await pp.goto(BASE);
  await pp.getByLabel('Dev email (local testing only)').fill('demo@cardshop.example');
  await pp.getByRole('button', { name: 'Dev sign in' }).click();
  await pp.getByText(/Good (morning|afternoon|evening)/).waitFor();
  const state = await pre.storageState();
  await pre.close();

  const ctx = await browser.newContext({
    viewport: VIEW, deviceScaleFactor: 2, storageState: state, timezoneId: 'America/Los_Angeles', locale: 'en-US',
    recordVideo: { dir: RAW, size: VIEW }, // the screen in the frame is ~the same size, so it stays sharp
  });
  await ctx.addInitScript(CURSOR);
  const p = await ctx.newPage();
  t0 = Date.now();
  const chapter = (title, sub) => { chapters.push({ t: (Date.now() - t0) / 1000, title, sub }); console.log(`▶ ${title}`); };
  const shot = (name) => p.screenshot({ path: path.join(SHOTS, `${String(chapters.length).padStart(2, '0')}-${name}.png`) });
  async function tap(loc, { pause = 500 } = {}) {
    await loc.scrollIntoViewIfNeeded();
    const box = await loc.boundingBox();
    if (box) { await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 18 }); await wait(180); }
    await loc.click();
    await wait(pause);
  }
  async function type(loc, text) { await tap(loc, { pause: 150 }); await loc.pressSequentially(text, { delay: 55 }); await wait(300); }
  async function scroll(px, steps = 14) { for (let i = 0; i < steps; i++) { await p.mouse.wheel(0, px / steps); await wait(45); } await wait(400); }
  const see = (re, timeout = 20000) => p.getByText(re).first().waitFor({ timeout });
  const nav = (name) => tap(p.locator('aside').getByRole('link', { name, exact: true }));

  await p.goto(BASE);
  await p.mouse.move(600, 420);
  await see(/Good (morning|afternoon|evening)/);
  await wait(600);

  // 1. Home
  chapter('Card Shop HQ', 'A simple business app for a young Pokémon card seller');
  await wait(3500);
  chapter('Your shop at a glance', 'Profit goal, next live show and this month — one screen');
  await shot('home');
  await scroll(320);
  await wait(1800);
  await scroll(-320);

  // 2. Add cards from a photo
  chapter('Snap a binder page', 'AI reads every card, matches it to the card database and prices it');
  await tap(p.getByRole('button', { name: /Scan cards/ }).first());
  await see('1 · Where are these from?');
  await wait(800);
  await tap(p.getByRole('radio', { name: /I bought them/ }));
  await type(p.getByLabel('I paid (total for all of them)'), '120');
  await type(p.getByLabel('From', { exact: true }), 'Card show');
  await tap(p.getByRole('button', { name: 'OK' }));
  const [chooser] = await Promise.all([p.waitForEvent('filechooser'), tap(p.getByRole('button', { name: /Choose photos/ }), { pause: 0 })]);
  await chooser.setFiles(binderPhoto);
  await see('Charmander', 40000);
  await see('Iono', 20000);
  await wait(1500);
  await shot('scan-results');
  chapter('Only check what needs a human', 'Confident matches are ready; anything unsure is flagged 👀');
  await scroll(380);
  await wait(1200);
  const looks = p.getByRole('button', { name: 'Looks right' }).first();
  if (await looks.count()) await tap(looks, { pause: 900 });
  await wait(800);
  chapter('The cost is split for you', '$120 spread across the cards by market value, to the cent');
  const saveBtn = p.getByRole('button', { name: /^(Save all|Check \d+)$/ });
  await tap(saveBtn, { pause: 1500 });
  await wait(2500);
  await shot('scan-saved');

  // 3. Inventory + lots
  chapter('Every card, its cost and value', 'Stock images, market prices and where each card is stored');
  await nav('Cards');
  await see(/on the shelf/);
  await wait(1500);
  await shot('cards');
  await scroll(500);
  await wait(1200);
  await scroll(-500);
  await tap(p.getByRole('link', { name: /Bulk lots/ }).or(p.getByRole('button', { name: /Bulk lots/ })).first());
  await wait(1800);
  chapter('Bulk lots pay themselves back', 'See how much of each binder or box you’ve earned back');
  await tap(p.getByText('Card show binder').first(), { pause: 1500 });
  await wait(2000);
  await shot('lot');

  // 4. A sale
  chapter('“I sold something” in seconds', 'Fees worked out automatically, profit shown before you save');
  await nav('Home');
  await tap(p.getByRole('button', { name: /I sold something/ }));
  await type(p.locator('#sale-search'), 'Gardevoir');
  await tap(p.getByRole('button', { name: /Gardevoir ex/ }).first(), { pause: 1500 });
  await wait(1500);
  await shot('sale');
  await tap(p.getByRole('button', { name: 'Save sale' }), { pause: 2200 });

  // 5. Money + P&L
  chapter('Money in, money out, real profit', 'Cash on hand, a chart, and how profit is worked out');
  await nav('Money');
  await wait(2200);
  await shot('money');
  await scroll(450);
  await wait(1500);
  await scroll(-450);
  chapter('A real Profit & Loss statement', 'Month by month, ready for taxes (CSV export)');
  await tap(p.getByText('Profit & Loss statement').first(), { pause: 2000 });
  await wait(1500);
  await shot('pnl');
  await scroll(300);
  await wait(1200);

  // 6. Price check + deal finder
  chapter('Price check any card', 'Live market prices and the best place to sell after fees');
  await nav('Cards');
  await tap(p.getByRole('button', { name: /Price check/ }).or(p.getByRole('link', { name: /Price check/ })).first());
  await type(p.getByLabel('Search the card database'), 'Charizard ex 199');
  await tap(p.getByRole('button', { name: /See prices for: Charizard ex/ }).first(), { pause: 2500 });
  await see('Best place to sell', 30000);
  await scroll(520);
  await wait(1500);
  await shot('price-check');
  const find = p.getByRole('button', { name: /Find listings/ });
  if (await find.count()) {
    chapter('Find deals across marketplaces', 'Live eBay, Whatnot, TCGplayer and Mercari listings, rated vs market');
    await tap(find);
    await see(/Found \d+ listings|No listings found/, 90000);
    await wait(1200);
    const check = p.getByRole('button', { name: /Check price/ }).first();
    if (await check.count()) {
      await tap(check);
      await p.waitForFunction(() => !document.body.innerText.includes('Reading…'), null, { timeout: 90000 });
    }
    await wait(1500);
    await shot('deals');
    await scroll(300);
    await wait(1500);
  }

  // 7. Grow + shop page
  chapter('Plan shows, track followers', 'Live-show checklists, recaps and follower growth across channels');
  await nav('Grow');
  await wait(2000);
  await scroll(600);
  await wait(1500);
  await shot('grow');
  await scroll(-600);
  chapter('One link for every bio', 'A public shop page with live shows, featured cards and all channels');
  await tap(p.getByText('Your shop page').first(), { pause: 1500 });
  await see(/Your page is live/);
  const avatarInput = p.locator('input[type=file][accept="image/*"]').first();
  await scroll(700);
  await tap(p.getByLabel('Choose shop picture'), { pause: 0 }).catch(() => {});
  await avatarInput.setInputFiles(logo);
  await wait(2500);
  await scroll(-900);
  await tap(p.getByText('QR code for shows and card shows'), { pause: 1500 });
  await wait(1500);
  await shot('share-kit');

  // 8. The public page + Discover
  chapter('What fans see', 'Next live show in their own time zone, “Remind me”, links and featured cards');
  await p.goto(`${BASE}/s/lightning-card-co`);
  await see('Lightning Card Co.');
  await p.mouse.move(600, 400);
  await wait(2500);
  await shot('public-page');
  await scroll(700, 24);
  await wait(1500);
  await scroll(900, 24);
  await wait(1500);
  chapter('Discover and grow together', 'Shops are listed on Discover, and referrals earn free AI credits');
  await p.goto(`${BASE}/discover`);
  await see('Discover card shops');
  await p.mouse.move(600, 400);
  await wait(3000);
  await shot('discover');

  // 9. AI credits / own AI + team
  chapter('AI your way', 'Shop credits, or connect your own Claude, OpenAI, Gemini or OpenRouter key');
  await p.goto(`${BASE}/settings#ai`);
  await see('Shop credits');
  await p.mouse.move(600, 400);
  await wait(2500);
  await shot('ai-settings');
  await tap(p.getByRole('radio', { name: 'OpenRouter' }), { pause: 1200 });
  await wait(1200);
  chapter('Built for families and teams', 'Roles for helpers and viewers, parent/guardian rules for teens');
  await nav('Team');
  await wait(3000);
  await shot('team');
  chapter('Card Shop HQ', 'Open source · run it yourself in minutes');
  await nav('Home');
  await wait(4000);

  const total = (Date.now() - t0) / 1000;
  await p.close();
  const video = await p.video().path();
  await ctx.close();
  await browser.close();
  fs.writeFileSync(path.join(RAW, 'chapters.json'), JSON.stringify({ total, chapters }, null, 2));
  fs.renameSync(video, path.join(RAW, 'tour.webm'));
  console.log(`Recorded ${total.toFixed(0)}s → framing…`);
  execFileSync(process.execPath, [path.join(__dirname, 'frame-demo.cjs')], { stdio: 'inherit' });
})().catch((e) => { console.error('Recording failed:', e); process.exit(1); });
