// Walks through the whole prototype in a browser: every tab, a planned ride with the meet-up, and sign-up.
// Run:  NODE_PATH=$(npm root -g) node prototype/test.js   (needs Playwright)
const { chromium } = require('playwright');
const assert = require('assert');
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 390, height: 844 } });
  const errors = []; p.on('pageerror', e => errors.push(e.message));
  const txt = async sel => (await p.textContent(sel)).replace(/\s+/g, ' ').trim();
  // Existing user: every tab
  await p.goto('' + require('url').pathToFileURL(__dirname).href + '/index.html');
  assert.match(await txt('.map-meta'), /min/);
  await p.click('[data-tab="4"]'); assert.match(await txt('main'), /Waved at you/);
  await p.click('[data-sec="ride"]'); assert.ok(await p.$('.fold.open.anim'), 'fold opens with animation');
  await p.click('[data-tab="12"]'); assert.match(await txt('main'), /Met before/);
  await p.click('[data-chat]'); await p.fill('.composer input', 'hello'); await p.click('.send-btn');
  await p.waitForTimeout(1900); assert.ok((await p.$$('.bubble')).length >= 3, 'message sent and replied');
  await p.click('[data-tab="8"]'); assert.match(await txt('main'), /rides/);
  await p.click('[data-mfold="friends"]'); assert.match(await txt('main'), /Zhi Hao/);
  await p.click('[data-tab="10"]'); assert.match(await txt('.stats'), /rides.*friends.*on your ride/);
  await p.click('.set-row[data-go="2"]'); assert.match(await txt('main'), /What do you like talking about/);
  // Tab bubble sits in the current tab
  await p.click('[data-tab="0"]'); assert.ok(await p.$('.tab[aria-current="page"] .tab-bubble'));
  // Book a ride, then live through it: the night before, the morning, walking, meeting, riding, ride over
  const name = await p.evaluate(() => { const m = findMatches(state.commute).out[0]; state.waves[m.p.n] = 'mutual'; state.planFor = m.p.n; state.plan = null; go(5); return m.p.n; });
  const first = new RegExp(name.split(' ')[0]);
  await p.fill('#spot', 'Blue cap'); await p.click('[data-confirm]');
  assert.match(await txt('.ticket'), first);
  assert.ok(!(await p.$('[data-startride]')), 'no start button on the ticket');
  await p.click('[data-tab="4"]'); assert.match(await txt('.next-ride'), first);
  await p.click('.next-ride'); await p.click('[data-stage="eve"]');
  assert.match(await txt('.ride-card'), /Tomorrow/);
  await p.click('[data-ticket]'); await p.click('[data-stage="today"]');
  assert.match(await txt('.ride-card'), /Today/);
  await p.click('[data-startride]');
  for (let k = 0; k < 40 && !(await p.$('[data-navmet]')); k++) await p.waitForTimeout(300);
  await p.click('[data-navmet]'); await p.waitForTimeout(2200);
  for (let k = 0; k < 80 && (await p.evaluate(() => state.step)) !== 6; k++) await p.waitForTimeout(300);
  assert.match(await txt('main'), /Ride over/);
  await p.click('[data-fb="rate"][data-val="great"]'); await p.click('[data-submit]');
  assert.equal(await p.evaluate(() => state.booked), null, 'the ride is done');
  // New user: sign-up ends in a full demo
  await p.goto('' + require('url').pathToFileURL(__dirname).href + '/new-user.html');
  // The story: tap answers, see what the commute adds up to, hold to commit
  await p.click('[data-sgo="50"]'); await p.click('[data-spick="stage"][data-val="jc1"]'); await p.click('[data-sgo="51"]');
  await p.click('[data-sgo="52"]'); await p.click('[data-val="scroll"]'); await p.click('[data-sgo="53"]');
  await p.click('[data-val="never"]'); await p.click('[data-sgo="54"]');
  for (const n of [55, 56]) await p.click(`[data-sgo="${n}"]`);
  assert.match(await txt('main'), /hours on the train/);
  for (const n of [58, 59, 60, 61]) await p.click(`[data-sgo="${n}"]`);
  await p.click('[data-sgoal="talk"]'); await p.click('[data-sgo="62"]');
  const hb = await (await p.$('#hold-btn')).boundingBox();
  await p.mouse.move(hb.x + 40, hb.y + 40); await p.mouse.down(); await p.waitForTimeout(1900); await p.mouse.up();
  assert.match(await txt('main'), /See you on the train/);
  await p.click('[data-go="21"]');
  await p.fill('#ob-phone', '91234567'); await p.click('[data-obnext="21"]');
  await p.fill('#ob-otp', '123456'); await p.click('[data-obnext="22"]');
  // JC only: a 33-year-old is turned away, a 17-year-old at Nanyang JC gets in
  await p.fill('#ob-name', 'Issac'); await p.fill('#ob-birthday', '1993-03-14'); await p.dispatchEvent('#ob-birthday', 'change');
  await p.selectOption('#ob-jc', 'Nanyang JC'); await p.click('[data-obnext="23"]');
  assert.equal(await p.evaluate(() => state.step), 23, 'adults cannot sign up');
  await p.fill('#ob-birthday', `${new Date().getFullYear() - 17}-03-14`); await p.dispatchEvent('#ob-birthday', 'change');
  await p.click('[data-obnext="23"]');
  await p.click('[data-obnext="24"]');
  for (const x of ['K-drama', 'Fitness', 'Reading']) await p.click(`[data-interest="${x}"]`);
  await p.click('[data-obnext="25"]'); await p.click('[data-obnext="26"]'); await p.check('#ob-agree'); await p.click('[data-obnext="27"]'); await p.click('[data-finish]');
  assert.match(await txt('main'), /Waved at you/);
  await p.click('[data-tab="10"]'); assert.match(await txt('main'), /Issac/);
  const ages = await p.evaluate(() => findMatches(state.commute).out.map(m => m.p.a));
  assert.ok(ages.length && ages.every(a => a >= 16 && a <= 18), 'everyone on the ride is a JC student aged 16-18');
  assert.deepEqual(errors, []);
  console.log('All app checks passed.');
  await b.close();
})().catch(e => { console.log('FAILED:', e.message); process.exit(1); });
