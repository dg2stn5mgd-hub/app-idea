// Screenshots of Carriage's sign-up for the Singpass User Journey (served from the local build)
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const ROOT = '/home/user/app-idea/prototype', OUT = __dirname + '/shots';
const site = 'https://carriage-eob.pages.dev', live = 'https://carriage-live.dg2stn5mgd.workers.dev';
(async () => {
  const b = await chromium.launch({ args: ['--lang=en-GB'], env: { ...process.env, LANG: 'en_GB.UTF-8', LANGUAGE: 'en_GB', LC_ALL: 'en_GB.UTF-8' } });
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block', locale: 'en-GB', timezoneId: 'Asia/Singapore' });
  const b64u = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  let answer = 'singpass=h.' + b64u({ sub: 'u-1', name: 'WEI TING LEE', dob: '2009-03-03', age: 17, src: 'singpass-staging' }) + '.s';
  await ctx.route(site + '/**', r => {
    const p = new URL(r.request().url()).pathname, file = p === '/new-user' ? 'new-user.html' : p === '/' ? 'index.html' : p.slice(1);
    try { r.fulfill({ body: fs.readFileSync(path.join(ROOT, file)), contentType: file.endsWith('.html') ? 'text/html' : undefined }); }
    catch (e) { r.fulfill({ status: 404, body: '' }); }
  });
  await ctx.route(live + '/**', r => {
    const u = new URL(r.request().url());
    if (u.pathname !== '/auth/start') return r.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
    r.fulfill({ contentType: 'text/html', body: `<script>location.replace(${JSON.stringify(u.searchParams.get('return') + '#' + answer)})</script>` });
  });
  await ctx.route(/onemap|tile|openstreetmap|carto/, r => r.abort());
  // Demo-only bits aren't part of the real journey: hide them in the pictures (on every page load)
  await ctx.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
    const st = document.createElement('style');
    st.textContent = '.banner, .skip-link, .sp-box > p.muted:last-child { display: none !important; }';
    document.head.appendChild(st);
  }));
  const p = await ctx.newPage();
  const errors = []; p.on('pageerror', e => errors.push(e.message));
  const start = async (extra = '') => {
    await p.goto(site + '/new-user');
    await p.evaluate(extra => { state.interests.add('Gaming'); eval(extra); go(23); }, extra);
    await p.waitForTimeout(400);
  };
  const shot = async name => { await p.waitForTimeout(500); await p.screenshot({ path: `${OUT}/${name}.png`, fullPage: true }); console.log(name, await p.evaluate(() => document.documentElement.scrollHeight)); };
  // 1. The form: Sign up with Singpass, or fill it in by hand
  await start(); await shot('1-form');
  // 4. Back from Singpass: name and age shown, birthday filled in and locked
  await p.click('.sp-btn'); await p.waitForSelector('.sp-done');
  await p.fill('#ob-name', 'Wei Ting'); await p.selectOption('#ob-gender', 'Woman');
  await p.evaluate(() => { document.activeElement.blur(); render(); });
  await shot('4-verified');
  // 5. Singpass unavailable: an error, and the form still works by hand
  await start("state.spError = 'unavailable'"); await shot('5-unavailable');
  await p.fill('#ob-name', 'Wei Ting'); await p.fill('#ob-birthday', '2009-03-03'); await p.dispatchEvent('#ob-birthday', 'change');
  await p.selectOption('#ob-gender', 'Woman');
  await shot('5-manual');
  await p.click('[data-obnext="23"]'); await p.waitForTimeout(300);
  console.log('after manual Next, step =', await p.evaluate(() => state.step));
  // Turned away: outside 16 to 18
  answer = 'singpass-error=age';
  await start(); await p.click('.sp-btn'); await p.waitForSelector('.sp-err'); await shot('x-age');
  console.log('errors', errors);
  await b.close();
})();
